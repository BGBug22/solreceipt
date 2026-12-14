// Receipt engine: wallet balances (Solana RPC) x prices and history (CoinGecko API) -> one JSON receipt
// that carries all four currencies, so the page can switch currency without another request.
// Rule: a number is either backed by a response we can point to, or it is reported as unavailable.
import crypto from 'node:crypto';
import { RateLimitError, publicUrl } from './coingecko.js';
import { TOKEN_PROGRAM, TOKEN_2022_PROGRAM, WSOL_MINT } from './solana.js';
import { CURRENCIES, RECEIPT_ROWS, checkAddress, isNum, shortAddr } from '../web/lib.js';

export const LIMITS = {
  multiChunk: 50,        // /onchain/.../tokens/multi: API refuses more than 50 addresses (verified: "maximum 50 addresses allowed")
  priceChunk: 100,       // /simple/token_price: 200 addresses per call worked, 300 returned HTTP 400; we stay at 100
  detailMax: 100,        // tokens fully looked up per receipt
  scanMax: 500,          // wallets with more tokens than detailMax are pre-ranked on DEX price, up to this many
  historyMax: RECEIPT_ROWS, // tokens that get a 90-day price history (the ones printed on the receipt)
  minReserveUsd: 10_000, // a DEX-only price is trusted only if its pools hold at least this much
  historyDays: 90,
};
export const SPYX = { mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', coinId: 'sp500-xstock', symbol: 'SPYx' };
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (x) => { const v = typeof x === 'string' ? Number(x) : x; return isNum(v) ? v : null; };

/** Display filter: a token whose name or symbol contains a profane/NSFW word is
 *  printed under its short mint address instead (amounts and prices untouched). */
const PROFANE_WORDS = /\b(cunt|milf|fuck\w*|fook\w*|shit\w*|bitch\w*|porn\w*|pussy|whore|slut|hentai|boobs|tits|nsfw)\b/i;
export function isProfaneLabel(...labels) {
  return labels.some((s) => typeof s === 'string' && PROFANE_WORDS.test(s.replace(/[^a-z0-9]+/gi, ' ')));
}

/** Merge token accounts into one balance per mint. Single-unit, zero-decimal tokens are counted as collectibles. */
export function mergeBalances(lists) {
  const by = new Map();
  for (const { programId, items } of lists) for (const it of items || []) {
    const cur = by.get(it.mint) || { mint: it.mint, raw: 0n, decimals: it.decimals, program: programId };
    cur.raw += BigInt(it.amount);
    by.set(it.mint, cur);
  }
  const fungible = [], nfts = [];
  for (const b of by.values()) {
    if (b.raw === 0n) continue;
    if (b.decimals === 0 && b.raw === 1n) { nfts.push(b.mint); continue; }
    const amount = Number(b.raw) / 10 ** b.decimals;
    fungible.push({ mint: b.mint, amount, decimals: b.decimals, program: b.program === TOKEN_2022_PROGRAM ? 'token-2022' : 'token' });
  }
  return { fungible, nfts };
}

/** Daily closes at 00:00 UTC from a CoinGecko market_chart response: { 'YYYY-MM-DD': price }. */
export function dailyFromMarketChart(data) {
  const out = {};
  for (const [ts, p] of data?.prices || []) if (ts % 86_400_000 === 0 && isNum(p)) out[day(ts)] = p;
  return out;
}
/** Daily opens (price at 00:00 UTC) from a CoinGecko onchain OHLCV response. */
export function dailyFromOhlcv(data) {
  const out = {};
  for (const c of data?.data?.attributes?.ohlcv_list || []) if (isNum(c?.[0]) && isNum(c?.[1])) out[day(c[0] * 1000)] = c[1];
  return out;
}
const firstDate = (series) => Object.keys(series).sort()[0] || null;
const lastDate = (series) => Object.keys(series).sort().pop() || null;

/** Decide which price (if any) a token gets. Never invents one. */
export function choosePrice({ listed, meta, fx }) {
  if (listed && isNum(listed.usd) && listed.usd > 0) {
    const price = {};
    for (const c of CURRENCIES) price[c] = isNum(listed[c]) ? listed[c] : (isNum(fx?.[c]) ? listed.usd * fx[c] : null);
    return { price, source: 'coingecko' };
  }
  const usd = num(meta?.priceUsd), reserve = num(meta?.reserveUsd);
  if (usd === null || usd <= 0) return { price: null, reason: 'no price on CoinGecko' };
  if (reserve === null || reserve < LIMITS.minReserveUsd) return { price: null, reason: `market too small to trust (pools hold ${reserve === null ? 'an unknown amount' : `about $${Math.round(reserve).toLocaleString('en-US')}`})` };
  const price = {};
  for (const c of CURRENCIES) price[c] = isNum(fx?.[c]) ? usd * fx[c] : null;
  return { price, source: 'dex', reserveUsd: reserve };
}

export function receiptNumber(address, generatedAt) {
  const h = crypto.createHash('sha256').update(`${address}|${generatedAt}`).digest('hex').toUpperCase();
  return `SR-${h.slice(0, 4)}-${h.slice(4, 8)}`;
}

export async function buildReceipt({ cg, rpc, address: input }) {
  const chk = checkAddress(input);
  if (!chk.ok) { const e = new Error(chk.message); e.status = 400; throw e; }
  const address = chk.address;
  const t0 = Date.now();
  const warnings = [], evidence = [];
  const ev = (label, res) => { if (res) evidence.push({ label, source: 'CoinGecko API', endpoint: res.path, url: publicUrl(cg.baseUrl, res.path, res.params), fetchedAt: res.fetchedAt }); };
  const soft = async (label, fn) => { try { return await fn(); } catch (e) { if (e instanceof RateLimitError) throw e; warnings.push(`${label}: unavailable (${e.message})`); return null; } };
  const cg0 = cg.calls().length, rpc0 = rpc.calls().length;

  // 1. balances (Solana RPC, read-only)
  const bal = await rpc.getBalance(address);
  const tk = await rpc.getTokenAccounts(address, TOKEN_PROGRAM);
  const tk22 = await rpc.getTokenAccounts(address, TOKEN_2022_PROGRAM);
  const rpcEv = (label, method, at) => evidence.push({ label, source: 'Solana RPC', endpoint: method, url: `https://${rpc.host}`, fetchedAt: at });
  rpcEv('SOL balance', 'getBalance', bal.fetchedAt);
  rpcEv('Token accounts (Token program)', 'getTokenAccountsByOwner', tk.fetchedAt);
  rpcEv('Token accounts (Token-2022 program)', 'getTokenAccountsByOwner', tk22.fetchedAt);
  const { fungible, nfts } = mergeBalances([{ programId: TOKEN_PROGRAM, items: tk.items }, { programId: TOKEN_2022_PROGRAM, items: tk22.items }]);
  const solAmount = bal.lamports / 1e9;

  // 2. base prices: SOL and SPYx in all four currencies (one call)
  const base = await cg.get('/simple/price', { ids: `solana,${SPYX.coinId}`, vs_currencies: CURRENCIES.join(',') });
  ev('SOL and SPYx price in USD, EUR, IDR, JPY', base);
  const solPrice = {}, spyxPrice = {}, fx = {};
  for (const c of CURRENCIES) { solPrice[c] = num(base.data?.solana?.[c]); spyxPrice[c] = num(base.data?.[SPYX.coinId]?.[c]); }
  if (!isNum(solPrice.usd) || solPrice.usd <= 0) throw new Error('CoinGecko returned no SOL price');
  for (const c of CURRENCIES) fx[c] = isNum(solPrice[c]) ? solPrice[c] / solPrice.usd : null;

  // 3. which tokens get a full lookup
  let detail = fungible, preRank = new Map(), notChecked = 0;
  if (fungible.length > LIMITS.detailMax) {
    const scan = fungible.slice(0, LIMITS.scanMax);
    notChecked = fungible.length - scan.length;
    for (const part of chunk(scan, LIMITS.priceChunk)) {
      const r = await soft('DEX price pre-ranking', () => cg.get(`/onchain/simple/networks/solana/token_price/${part.map((t) => t.mint).join(',')}`, { include_total_reserve_in_usd: 'true' }));
      if (!r) continue;
      ev(`DEX price pre-ranking (${part.length} tokens)`, r);
      const a = r.data?.data?.attributes || {};
      for (const t of part) preRank.set(t.mint, { priceUsd: num(a.token_prices?.[t.mint]), reserveUsd: num(a.total_reserve_in_usd?.[t.mint]) });
    }
    const worth = (t) => { const p = preRank.get(t.mint); return p && isNum(p.priceUsd) && isNum(p.reserveUsd) && p.reserveUsd >= LIMITS.minReserveUsd ? t.amount * p.priceUsd : -1; };
    detail = scan.slice().sort((a, b) => worth(b) - worth(a)).slice(0, LIMITS.detailMax);
    warnings.push(`This wallet holds ${fungible.length} different tokens. ${scan.length} were checked and the ${detail.length} largest were looked up in full.${notChecked ? ` ${notChecked} were not checked.` : ''}`);
  }
  const detailSet = new Set(detail.map((t) => t.mint));

  // 4. token names, DEX price and pool size (CoinGecko onchain) + listed market price (CoinGecko)
  const meta = new Map(), listed = new Map();
  await Promise.all([
    ...chunk(detail, LIMITS.multiChunk).map(async (part) => {
      const r = await soft('Token names and DEX prices', () => cg.get(`/onchain/networks/solana/tokens/multi/${part.map((t) => t.mint).join(',')}`));
      if (!r) return;
      ev(`Token names, DEX price, pool size (${part.length} tokens)`, r);
      for (const d of r.data?.data || []) {
        const a = d.attributes || {};
        const profane = isProfaneLabel(a.name, a.symbol);
        meta.set(a.address, { name: profane ? null : (a.name || null), symbol: profane ? null : (a.symbol || null), image: !profane && a.image_url && /^https:\/\//.test(a.image_url) ? a.image_url : null, coinId: a.coingecko_coin_id || null,
          priceUsd: num(a.price_usd), reserveUsd: num(a.total_reserve_in_usd), topPool: (d.relationships?.top_pools?.data?.[0]?.id || '').replace(/^solana_/, '') || null });
      }
    }),
    ...chunk(detail, LIMITS.priceChunk).map(async (part) => {
      const r = await soft('Market prices', () => cg.get('/simple/token_price/solana', { contract_addresses: part.map((t) => t.mint).join(','), vs_currencies: CURRENCIES.join(',') }));
      if (!r) return;
      ev(`Market price in USD, EUR, IDR, JPY (${part.length} tokens)`, r);
      for (const [mint, p] of Object.entries(r.data || {})) listed.set(mint, p);
    }),
  ]);

  // 5. price every holding or say why not
  const holdings = [], unpriced = [];
  const valueOf = (amount, price) => { const v = {}; for (const c of CURRENCIES) v[c] = isNum(price?.[c]) ? amount * price[c] : null; return v; };
  if (solAmount > 0) holdings.push({ kind: 'native', mint: null, symbol: 'SOL', name: 'Solana', image: null, amount: solAmount, price: solPrice, value: valueOf(solAmount, solPrice), source: 'coingecko', solscan: `https://solscan.io/account/${address}` });
  for (const t of fungible) {
    const m = meta.get(t.mint) || preRank.get(t.mint) || null;
    const baseRow = { kind: 'token', mint: t.mint, symbol: t.mint === WSOL_MINT ? 'wSOL' : (m?.symbol || shortAddr(t.mint)), name: t.mint === WSOL_MINT ? 'Wrapped SOL' : (m?.name || null), image: m?.image || null, amount: t.amount, program: t.program, solscan: `https://solscan.io/token/${t.mint}` };
    if (!detailSet.has(t.mint) && !preRank.has(t.mint)) { unpriced.push({ ...baseRow, reason: 'not checked (wallet holds too many tokens)' }); continue; }
    const ch = choosePrice({ listed: listed.get(t.mint), meta: m, fx });
    if (!ch.price) { unpriced.push({ ...baseRow, reason: ch.reason }); continue; }
    holdings.push({ ...baseRow, price: ch.price, value: valueOf(t.amount, ch.price), source: ch.source, reserveUsd: ch.reserveUsd ?? num(m?.reserveUsd), coinId: m?.coinId || null, topPool: m?.topPool || null, usesSolHistory: t.mint === WSOL_MINT });
  }
  holdings.sort((a, b) => (b.value.usd ?? 0) - (a.value.usd ?? 0));
  const totals = {};
  for (const c of CURRENCIES) totals[c] = holdings.every((h) => isNum(h.value[c])) ? holdings.reduce((s, h) => s + h.value[c], 0) : null;

  // 6. 90-day history: SOL in four currencies, SPYx, and the tokens printed on the receipt
  const mc = { days: String(LIMITS.historyDays + 2), interval: 'daily' }; // +2: the response ends with a 'now' point and we need a full 90 days back
  const long = { ttl: 10 * 60_000 };
  const history = { dates: [], sol: {}, spyx: {}, tokens: {} };
  await Promise.all([
    ...CURRENCIES.map(async (c) => {
      const r = await soft(`SOL price history in ${c.toUpperCase()}`, () => cg.get('/coins/solana/market_chart', { vs_currency: c, ...mc }, long));
      if (r) { history.sol[c] = dailyFromMarketChart(r.data); ev(`SOL daily price, ${LIMITS.historyDays} days, ${c.toUpperCase()}`, r); }
    }),
    (async () => {
      const r = await soft('SPYx price history', () => cg.get(`/coins/${SPYX.coinId}/market_chart`, { vs_currency: 'usd', ...mc }, long));
      if (r) { history.spyx.usd = dailyFromMarketChart(r.data); ev(`SPYx daily price, ${LIMITS.historyDays} days, USD`, r); }
    })(),
    ...holdings.filter((h) => h.kind === 'token' && !h.usesSolHistory).slice(0, LIMITS.historyMax).map(async (h) => {
      let series = null, via = null, why = null;
      const today = day(cg.now ? cg.now() : Date.now());
      const stale = (x) => { const l = lastDate(x); return !l || (Date.parse(today) - Date.parse(l)) / 86_400_000 > 3; };
      if (h.source === 'coingecko') {
        try {
          const r = await cg.get(`/coins/solana/contract/${h.mint}/market_chart`, { vs_currency: 'usd', ...mc }, long);
          series = dailyFromMarketChart(r.data); via = 'market'; ev(`${h.symbol} daily price, USD`, r);
        } catch (e) { if (e instanceof RateLimitError) throw e; why = `CoinGecko HTTP ${e.status || 'error'}`; }
      }
      // DEX-only tokens, and listed tokens whose market history is empty or stops early, use the daily DEX price of their largest pool
      if ((!series || stale(series)) && h.topPool) {
        try {
          const r = await cg.get(`/onchain/networks/solana/pools/${h.topPool}/ohlcv/day`, { limit: String(LIMITS.historyDays + 2), currency: 'usd', token: h.mint }, long);
          const dex = dailyFromOhlcv(r.data);
          if (Object.keys(dex).length && (!series || !stale(dex) || Object.keys(dex).length > Object.keys(series).length)) { series = dex; via = 'dex'; ev(`${h.symbol} daily DEX price, USD`, r); }
        } catch (e) { if (e instanceof RateLimitError) throw e; why = why || `CoinGecko HTTP ${e.status || 'error'}`; }
      }
      if (!series || !Object.keys(series).length) { history.tokens[h.mint] = { unavailable: why || 'no data returned', usd: {} }; return; }
      history.tokens[h.mint] = { via, firstDate: firstDate(series), lastDate: lastDate(series), days: Object.keys(series).length, usd: series };
    }),
  ]);
  if (history.sol.usd) history.dates = Object.keys(history.sol.usd).sort().slice(-(LIMITS.historyDays + 1));

  const generatedAt = new Date(cg.now ? cg.now() : Date.now()).toISOString();
  const histTokens = Object.values(history.tokens);
  return {
    app: 'SolReceipt', address, generatedAt, mode: cg.mode, receiptNo: receiptNumber(address, generatedAt),
    attribution: 'Data by CoinGecko API', currencies: CURRENCIES, fx, solPrice, spyxPrice,
    holdings, unpriced, totals,
    counts: {
      tokenAccounts: tk.accounts + tk22.accounts, tokens: fungible.length, nfts: nfts.length, priced: holdings.filter((h) => h.kind === 'token').length,
      unpriced: unpriced.length, notChecked, withHistory: histTokens.filter((h) => !h.unavailable).length, historyUnavailable: histTokens.filter((h) => h.unavailable).length,
      historyNotRequested: Math.max(0, holdings.filter((h) => h.kind === 'token' && !h.usesSolHistory).length - histTokens.length),
    },
    history, warnings, evidence,
    links: { solscan: `https://solscan.io/account/${address}`, coingecko: 'https://www.coingecko.com/en/api' },
    stats: { ms: Date.now() - t0, coingeckoCalls: cg.calls().length - cg0, rpcCalls: rpc.calls().length - rpc0 },
  };
}
