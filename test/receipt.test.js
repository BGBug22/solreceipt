import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mergeBalances, dailyFromMarketChart, dailyFromOhlcv, choosePrice, receiptNumber, buildReceipt, isProfaneLabel, LIMITS, SPYX } from '../src/receipt.js';
import { createSnapshotClient, RateLimitError, ApiError, cacheKey, publicUrl, createLiveClient } from '../src/coingecko.js';
import { createSnapshotRpc, createLiveRpc, slimAccounts, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, WSOL_MINT } from '../src/solana.js';
import { SNAPSHOT_PATH } from '../src/config.js';
import { EXAMPLES } from '../src/examples.js';
import { CURRENCIES, whatIf, isNum, receiptRows } from '../web/lib.js';

const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
const ADDR = EXAMPLES[0].address;
const DAY = 86_400_000, T0 = Date.UTC(2026, 11, 6, 11, 30);
const midnight = (i) => Date.UTC(2026, 11, 6) - i * DAY;

test('mergeBalances: sums accounts per mint, drops empties, separates collectibles', () => {
  const { fungible, nfts } = mergeBalances([
    { programId: TOKEN_PROGRAM, items: [{ mint: 'A', amount: '1500000', decimals: 6 }, { mint: 'A', amount: '500000', decimals: 6 }, { mint: 'NFT', amount: '1', decimals: 0 }, { mint: 'TICKETS', amount: '3', decimals: 0 }] },
    { programId: TOKEN_2022_PROGRAM, items: [{ mint: 'B', amount: '250', decimals: 2 }] },
  ]);
  assert.deepEqual(fungible, [{ mint: 'A', amount: 2, decimals: 6, program: 'token' }, { mint: 'TICKETS', amount: 3, decimals: 0, program: 'token' }, { mint: 'B', amount: 2.5, decimals: 2, program: 'token-2022' }]);
  assert.deepEqual(nfts, ['NFT']);
});
test('slimAccounts keeps only non-empty parsed token accounts', () => {
  const acc = (mint, amount, decimals) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } } });
  const s = slimAccounts([acc('A', '10', 1), acc('B', '0', 6), { account: { data: {} } }, acc('C', 'x', 0)]);
  assert.equal(s.accounts, 4);
  assert.deepEqual(s.items, [{ mint: 'A', amount: '10', decimals: 1 }]);
});
test('daily series parsers keep 00:00 UTC points only', () => {
  assert.deepEqual(dailyFromMarketChart({ prices: [[midnight(1), 2], [midnight(0), 3], [T0, 3.1], [midnight(2), null]] }), { '2026-12-05': 2, '2026-12-06': 3 });
  assert.deepEqual(dailyFromOhlcv({ data: { attributes: { ohlcv_list: [[midnight(0) / 1000, 5, 6, 4, 5.5, 10], [midnight(1) / 1000, 4]] } } }), { '2026-12-06': 5, '2026-12-05': 4 });
  assert.deepEqual(dailyFromMarketChart({}), {});
  assert.deepEqual(dailyFromOhlcv(null), {});
});
test('choosePrice: market price first, pool price only above the liquidity floor, otherwise no price', () => {
  const fx = { usd: 1, eur: 0.9, idr: 18000, jpy: 160 };
  assert.deepEqual(choosePrice({ listed: { usd: 2, eur: 1.8, idr: 36000, jpy: 320 }, meta: { priceUsd: 9, reserveUsd: 1e9 }, fx }), { price: { usd: 2, eur: 1.8, idr: 36000, jpy: 320 }, source: 'coingecko' });
  assert.deepEqual(choosePrice({ listed: { usd: 2 }, meta: null, fx }).price, { usd: 2, eur: 1.8, idr: 36000, jpy: 320 });
  const dex = choosePrice({ listed: undefined, meta: { priceUsd: 0.5, reserveUsd: 25_000 }, fx });
  assert.equal(dex.source, 'dex'); assert.equal(dex.price.idr, 9000); assert.equal(dex.reserveUsd, 25_000);
  assert.match(choosePrice({ meta: { priceUsd: 0.5, reserveUsd: 9_999 }, fx }).reason, /market too small to trust \(pools hold about \$9,999\)/);
  assert.match(choosePrice({ meta: { priceUsd: 0.5, reserveUsd: null }, fx }).reason, /unknown amount/);
  assert.equal(choosePrice({ meta: { priceUsd: null, reserveUsd: 1e6 }, fx }).reason, 'no price on CoinGecko');
  assert.equal(choosePrice({ meta: null, fx }).price, null);
  assert.equal(choosePrice({ listed: { usd: 0 }, meta: null, fx }).price, null);
  assert.equal(LIMITS.minReserveUsd, 10_000);
});
test('receipt number is stable and shaped SR-XXXX-XXXX', () => {
  const n = receiptNumber(ADDR, '2026-12-06T11:30:00.000Z');
  assert.match(n, /^SR-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(n, receiptNumber(ADDR, '2026-12-06T11:30:00.000Z'));
  assert.notEqual(n, receiptNumber(ADDR, '2026-12-06T11:31:00.000Z'));
});
test('public URLs and cache keys never carry a key', () => {
  assert.equal(cacheKey('/x', { b: 2, a: 1 }), '/x?a=1&b=2');
  assert.equal(publicUrl('https://pro-api.coingecko.com/api/v3', '/simple/price', { vs_currencies: 'usd,eur', ids: 'solana' }), 'https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd,eur');
});

// ---- fake clients: a small wallet with an old token, a 45-day-old pool token, a 10-day-old listed token, a token whose history fails ----
function fakes({ fail = {}, rate = null } = {}) {
  const calls = [], rpcCalls = [];
  const chart = (fn, n = 92) => ({ prices: [...Array.from({ length: n }, (_, k) => [midnight(n - 1 - k), fn(n - 1 - k)]), [T0, fn(0)]] });
  const cg = { mode: 'live', baseUrl: 'https://pro-api.coingecko.com/api/v3', now: () => T0, calls: () => calls, isHalted: () => false,
    async get(path, params = {}) {
      if (rate && path.includes(rate)) throw new RateLimitError('CoinGecko', path);
      for (const k of Object.keys(fail)) if (path.includes(k)) throw new ApiError(path, fail[k], 'nope');
      calls.push(path);
      const ok = (data) => ({ data, fetchedAt: new Date(T0).toISOString(), path, params });
      if (path === '/simple/price') return ok({ solana: { usd: 60, eur: 54, idr: 1_080_000, jpy: 9600 }, [SPYX.coinId]: { usd: 700, eur: 630, idr: 12_600_000, jpy: 112_000 } });
      if (path.includes('/tokens/multi/')) return ok({ data: [
        { attributes: { address: 'OLDmint', name: 'Old Coin', symbol: 'OLD', image_url: 'https://img/x.png', coingecko_coin_id: 'old', price_usd: '2.01', total_reserve_in_usd: '500000' }, relationships: { top_pools: { data: [{ id: 'solana_POOLOLD' }] } } },
        { attributes: { address: 'NEW45mint', name: 'Pool Coin', symbol: 'NEW45', image_url: 'javascript:alert(1)', coingecko_coin_id: null, price_usd: '5', total_reserve_in_usd: '40000' }, relationships: { top_pools: { data: [{ id: 'solana_POOL45' }] } } },
        { attributes: { address: 'NEW10mint', name: 'Fresh', symbol: 'NEW10', coingecko_coin_id: 'fresh', price_usd: '1', total_reserve_in_usd: '90000' }, relationships: { top_pools: { data: [] } } },
        { attributes: { address: 'THINmint', name: 'Thin', symbol: 'THIN', price_usd: '100', total_reserve_in_usd: '800' } },
        { attributes: { address: 'ERRmint', name: 'Err', symbol: 'ERR', coingecko_coin_id: 'err', price_usd: '3', total_reserve_in_usd: '70000' }, relationships: { top_pools: { data: [] } } },
      ] });
      if (path === '/simple/token_price/solana') return ok({ OLDmint: { usd: 2, eur: 1.8, idr: 36000, jpy: 320 }, NEW10mint: { usd: 1, eur: 0.9, idr: 18000, jpy: 160 }, ERRmint: { usd: 3, eur: 2.7, idr: 54000, jpy: 480 }, [WSOL_MINT]: { usd: 60, eur: 54, idr: 1_080_000, jpy: 9600 } });
      if (path === '/coins/solana/market_chart') { const m = { usd: 1, eur: 0.9, idr: 18000, jpy: 160 }[params.vs_currency]; return ok(chart((ago) => (60 + (40 * ago) / 90) * m)); }
      if (path === `/coins/${SPYX.coinId}/market_chart`) return ok(chart((ago) => 700 + (70 * ago) / 90));
      if (path === '/coins/solana/contract/OLDmint/market_chart') return ok(chart(() => 1));
      if (path === '/coins/solana/contract/NEW10mint/market_chart') return ok(chart(() => 1, 11)); // API returns only the days that exist
      if (path === '/coins/solana/contract/ERRmint/market_chart') throw new ApiError(path, 404, 'coin not found');
      if (path.includes('/pools/POOL45/ohlcv/day')) return ok({ data: { attributes: { ohlcv_list: Array.from({ length: 46 }, (_, k) => [midnight(k) / 1000, 4, 5, 3, 4, 100]) } } });
      throw new ApiError(path, 404, 'unexpected call in test');
    } };
  const rpc = { mode: 'live', host: 'api.mainnet-beta.solana.com', calls: () => rpcCalls, isHalted: () => false,
    async getBalance() { rpcCalls.push('getBalance'); return { lamports: 1_500_000_000, fetchedAt: new Date(T0).toISOString() }; },
    async getTokenAccounts(_a, prog) { rpcCalls.push('getTokenAccountsByOwner'); return prog === TOKEN_PROGRAM
      ? { accounts: 7, fetchedAt: new Date(T0).toISOString(), items: [{ mint: 'OLDmint', amount: '100000000', decimals: 6 }, { mint: 'NEW10mint', amount: '10000', decimals: 3 }, { mint: 'THINmint', amount: '5', decimals: 0 }, { mint: 'GHOSTmint', amount: '777', decimals: 0 }, { mint: 'NFTmint', amount: '1', decimals: 0 }, { mint: WSOL_MINT, amount: '500000000', decimals: 9 }] }
      : { accounts: 2, fetchedAt: new Date(T0).toISOString(), items: [{ mint: 'NEW45mint', amount: '1000', decimals: 2 }, { mint: 'ERRmint', amount: '20', decimals: 1 }] }; } };
  return { cg, rpc, calls };
}

test('buildReceipt: prices, totals, unpriced reasons, counts', async () => {
  const { cg, rpc } = fakes();
  const r = await buildReceipt({ cg, rpc, address: ADDR });
  assert.equal(r.address, ADDR); assert.equal(r.mode, 'live'); assert.equal(r.attribution, 'Data by CoinGecko API');
  assert.deepEqual(r.holdings.map((h) => h.symbol), ['OLD', 'SOL', 'NEW45', 'wSOL', 'NEW10', 'ERR']);
  const by = Object.fromEntries(r.holdings.map((h) => [h.symbol, h]));
  assert.equal(by.OLD.value.usd, 200); assert.equal(by.OLD.source, 'coingecko'); assert.equal(by.OLD.value.idr, 100 * 36000);
  assert.equal(by.SOL.amount, 1.5); assert.equal(by.SOL.value.jpy, 1.5 * 9600);
  assert.equal(by.NEW45.source, 'dex'); assert.equal(by.NEW45.value.usd, 50); assert.equal(by.NEW45.value.idr, 50 * 18000); assert.equal(by.NEW45.image, null);
  assert.equal(by.wSOL.usesSolHistory, true); assert.equal(by.wSOL.value.usd, 30);
  assert.equal(r.totals.usd, 200 + 90 + 50 + 30 + 10 + 6);
  for (const c of CURRENCIES) assert.ok(isNum(r.totals[c]));
  const why = Object.fromEntries(r.unpriced.map((u) => [u.mint, u.reason]));
  assert.match(why.THINmint, /market too small to trust \(pools hold about \$800\)/);
  assert.equal(why.GHOSTmint, 'no price on CoinGecko');
  assert.deepEqual(r.counts, { tokenAccounts: 9, tokens: 7, nfts: 1, priced: 5, unpriced: 2, notChecked: 0, withHistory: 3, historyUnavailable: 1, historyNotRequested: 0 });
  assert.deepEqual(r.fx, { usd: 1, eur: 0.9, idr: 18000, jpy: 160 });
  assert.equal(r.stats.rpcCalls, 3);
  assert.ok(r.evidence.length >= 10 && r.evidence.every((e) => e.fetchedAt && !/api_key|x-cg/i.test(e.url)));
  assert.equal(r.evidence.filter((e) => e.source === 'Solana RPC').length, 3);
  assert.deepEqual(r.warnings, []);
});
test('buildReceipt + what-if: token younger than 90 days (real API shape: fewer daily points) is excluded transparently', async () => {
  const { cg, rpc } = fakes();
  const r = await buildReceipt({ cg, rpc, address: ADDR });
  assert.equal(r.history.dates.length, 91);
  assert.equal(r.history.dates[90], '2026-12-06'); assert.equal(r.history.dates[0], '2026-09-07');
  assert.equal(r.history.tokens.NEW45mint.via, 'dex'); assert.equal(r.history.tokens.NEW45mint.days, 46); assert.equal(r.history.tokens.NEW45mint.firstDate, '2026-10-22');
  assert.equal(r.history.tokens.NEW10mint.days, 11); assert.equal(r.history.tokens.NEW10mint.firstDate, '2026-11-26');
  assert.match(r.history.tokens.ERRmint.unavailable, /CoinGecko HTTP 404/);
  const w90 = whatIf(r, 90, 'usd');
  assert.equal(w90.ok, true);
  assert.deepEqual(w90.included, ['OLD', 'SOL', 'wSOL']);
  const ex = Object.fromEntries(w90.excluded.map((e) => [e.symbol, e.reason]));
  assert.equal(ex.NEW45, 'no price 90 days ago: its price history starts 2026-10-22');
  assert.equal(ex.NEW10, 'no price 90 days ago: its price history starts 2026-11-26');
  assert.equal(ex.ERR, 'price history unavailable (CoinGecko HTTP 404)');
  assert.ok(Math.abs(w90.mix.then - (100 * 1 + 2 * 100)) < 1e-9);  // SOL was 100 ninety days ago
  assert.ok(Math.abs(w90.mix.now - (200 + 120)) < 1e-9);
  assert.ok(Math.abs(w90.sol.pct - -40) < 1e-9);
  assert.ok(Math.abs(w90.spyx.pct - (700 / 770 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(w90.coveragePct - (320 / 386) * 100) < 1e-9);
  const w30 = whatIf(r, 30, 'usd');
  assert.deepEqual(w30.included, ['OLD', 'SOL', 'NEW45', 'wSOL']);
  assert.equal(Object.fromEntries(w30.excluded.map((e) => [e.symbol, e.reason])).NEW10, 'no price 30 days ago: its price history starts 2026-11-26');
});
test('buildReceipt degrades honestly when one CoinGecko endpoint fails', async () => {
  const { cg, rpc } = fakes({ fail: { '/tokens/multi/': 500 } });
  const r = await buildReceipt({ cg, rpc, address: ADDR });
  assert.ok(r.warnings.some((w) => /Token names and DEX prices: unavailable/.test(w)));
  assert.deepEqual(r.holdings.map((h) => h.source), Array(r.holdings.length).fill('coingecko')); // pool-priced token is gone, not guessed
  assert.ok(r.unpriced.some((u) => u.mint === 'NEW45mint' && u.reason === 'no price on CoinGecko'));
  const noHist = await buildReceipt({ ...fakes({ fail: { [`/coins/${SPYX.coinId}/market_chart`]: 502 } }), address: ADDR });
  const w = whatIf(noHist, 30, 'usd');
  assert.equal(w.ok, true); assert.equal(w.spyx, null); assert.ok(w.sol);
});
test('buildReceipt stops on a rate limit and rejects bad addresses', async () => {
  await assert.rejects(buildReceipt({ ...fakes({ rate: '/simple/token_price' }), address: ADDR }), RateLimitError);
  await assert.rejects(buildReceipt({ ...fakes({ rate: '/contract/OLDmint' }), address: ADDR }), RateLimitError);
  await assert.rejects(buildReceipt({ ...fakes(), address: 'not-an-address' }), (e) => e.status === 400);
});
test('large wallets are pre-ranked and the limit is reported, not hidden', async () => {
  const f = fakes();
  const many = Array.from({ length: 130 }, (_, i) => ({ mint: `M${String(i).padStart(3, '0')}`, amount: '1000', decimals: 0 }));
  f.rpc.getTokenAccounts = async (_a, prog) => (prog === TOKEN_PROGRAM ? { accounts: 130, items: many, fetchedAt: 'x' } : { accounts: 0, items: [], fetchedAt: 'x' });
  const seen = [];
  const orig = f.cg.get;
  f.cg.get = async (path, params) => {
    if (path.includes('/onchain/simple/networks/solana/token_price/')) { const ms = path.split('/').pop().split(','); seen.push(ms.length); return { data: { data: { attributes: { token_prices: Object.fromEntries(ms.map((m) => [m, m === 'M129' ? '9' : '0.001'])), total_reserve_in_usd: Object.fromEntries(ms.map((m) => [m, '50000'])) } } }, fetchedAt: 'x', path, params }; }
    if (path.includes('/tokens/multi/')) { const ms = path.split('/').pop().split(','); seen.push(-ms.length); return { data: { data: [] }, fetchedAt: 'x', path, params }; }
    if (path === '/simple/token_price/solana') return { data: {}, fetchedAt: 'x', path, params };
    return orig(path, params);
  };
  const r = await buildReceipt({ ...f, address: ADDR });
  assert.deepEqual(seen.filter((n) => n > 0), [100, 30]);              // pre-rank in chunks of 100
  assert.deepEqual(seen.filter((n) => n < 0), [-50, -50]);             // full lookup of the top 100 in chunks of 50
  assert.equal(r.counts.tokens, 130);
  assert.match(r.warnings[0], /holds 130 different tokens\. 130 were checked and the 100 largest were looked up in full/);
  assert.equal(r.holdings.find((h) => h.kind === 'token').value.usd, 9000); // M129 ranked first via pool price
  assert.equal(r.holdings.length + r.unpriced.length, 131);
});

test('snapshot: the three example wallets build offline with consistent numbers', async () => {
  assert.ok(!/C[G]-|x-cg-pro-api-key|hsurr/.test(JSON.stringify(snap)));
  for (const e of EXAMPLES) {
    const r = await buildReceipt({ cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), address: e.address });
    assert.equal(r.mode, 'snapshot'); assert.equal(r.generatedAt, snap.capturedAt);
    assert.ok(r.holdings.length >= 3 && r.totals.usd > 0, e.label);
    for (const c of CURRENCIES) assert.ok(Math.abs(r.holdings.reduce((s, h) => s + h.value[c], 0) - r.totals[c]) < 1e-6 * r.totals[c]);
    for (const h of r.holdings) assert.ok(Math.abs(h.amount * h.price.usd - h.value.usd) < 1e-9 * Math.max(1, h.value.usd));
    assert.equal(r.counts.priced + r.counts.unpriced, r.counts.tokens);
    assert.ok(r.counts.tokenAccounts >= 5 && r.counts.tokenAccounts <= 2000 && r.counts.tokens <= 40, 'reasonable size, not a whale');
    assert.ok(r.totals.usd < 1000, 'small example wallet');
    const { rows } = receiptRows(r, 'idr'); assert.ok(rows.length <= 12);
    for (const d of [30, 90]) { const w = whatIf(r, d, 'idr'); assert.equal(w.ok, true, `${e.label} ${d}d`); assert.ok(w.sol && w.spyx); assert.equal(w.points.length, d + 1); assert.ok(w.points.every((p) => isNum(p.sol) && isNum(p.spyx))); }
    assert.deepEqual(r.warnings, []);
  }
  await assert.rejects(buildReceipt({ cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), address: '11111111111111111111111111111111' }), /not in the recorded snapshot/);
});

test('live clients: key only in the header, 429 halts, RPC errors are typed', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => { seen.push({ url, headers: opts.headers }); return seen.length === 1 ? { ok: true, status: 200, json: async () => ({ ok: 1 }) } : { ok: false, status: 429, text: async () => '' }; };
  const cg = createLiveClient({ apiKey: 'test-key-value', baseUrl: 'https://pro-api.coingecko.com/api/v3', fetchImpl });
  const a = await cg.get('/ping');
  assert.deepEqual(a.data, { ok: 1 });
  assert.equal(seen[0].headers['x-cg-pro-api-key'], 'test-key-value');
  assert.ok(!seen[0].url.includes('test-key-value'));
  assert.equal((await cg.get('/ping')).data.ok, 1); assert.equal(seen.length, 1); // cached
  await assert.rejects(cg.get('/other'), RateLimitError);
  assert.equal(cg.isHalted(), true);
  await assert.rejects(cg.get('/third'), RateLimitError); assert.equal(seen.length, 2); // no more network after a 429
  assert.ok(!JSON.stringify(cg.calls()).includes('test-key-value'));
  const rpc = createLiveRpc({ rpcUrl: 'https://api.mainnet-beta.solana.com', fetchImpl: async () => ({ ok: false, status: 429 }) });
  await assert.rejects(rpc.getBalance(ADDR), RateLimitError);
  const rpc2 = createLiveRpc({ rpcUrl: 'https://api.mainnet-beta.solana.com', fetchImpl: async (_u, o) => ({ ok: true, status: 200, json: async () => (JSON.parse(o.body).method === 'getBalance' ? { result: { value: 5 } } : { error: { code: -32602, message: 'bad' } }) }) });
  assert.equal((await rpc2.getBalance(ADDR)).lamports, 5);
  await assert.rejects(rpc2.getTokenAccounts(ADDR, TOKEN_PROGRAM), /Solana RPC HTTP 200 on getTokenAccountsByOwner: bad/);
});
test('profane/NSFW token labels are filtered from the printed receipt', async () => {
  assert.equal(isProfaneLabel('YA FOOKIN CUNT', '$fook'), true);
  assert.equal(isProfaneLabel('PEPE Milf', 'MILF'), true);
  assert.equal(isProfaneLabel('Pudgy Penguins', 'PENGU'), false);
  assert.equal(isProfaneLabel('Fartcoin Inu', 'Fartinu'), false);
  assert.equal(isProfaneLabel(null, undefined), false);
  for (const e of EXAMPLES) {
    const r = await buildReceipt({ cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), address: e.address });
    for (const h of [...r.holdings, ...r.unpriced]) assert.equal(isProfaneLabel(h.name, h.symbol), false, `${h.symbol}/${h.name}`);
  }
});
