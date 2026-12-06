// Live smoke test: one receipt per example wallet straight from the Solana RPC and the CoinGecko API
// (needs COINGECKO_API_KEY). Prints numbers only: never the key, never request headers. Exits non-zero on failure.
import { getConfig, loadDotEnv } from '../src/config.js';
import { createLiveClient, RateLimitError } from '../src/coingecko.js';
import { createLiveRpc } from '../src/solana.js';
import { buildReceipt } from '../src/receipt.js';
import { EXAMPLES } from '../src/examples.js';
import { CURRENCIES, fmtMoney, fmtPct, whatIf, cardSvg, isNum } from '../web/lib.js';

loadDotEnv();
const cfg = getConfig();
if (cfg.mode !== 'live') { console.error('smoke: COINGECKO_API_KEY is not set (live test needs it)'); process.exit(2); }
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`); };
const cg = createLiveClient(cfg), rpc = createLiveRpc(cfg);
console.log(`CoinGecko host ${new URL(cfg.baseUrl).host} · Solana RPC host ${rpc.host}`);
try {
  for (const e of EXAMPLES) {
    const r = await buildReceipt({ cg, rpc, address: e.address });
    const c = r.counts;
    console.log(`\n${e.label} ${e.address}`);
    console.log(`  ${c.tokenAccounts} token accounts · ${c.tokens} tokens · ${c.priced} priced · ${c.unpriced} unpriced · ${c.nfts} NFTs · history ${c.withHistory} ok / ${c.historyUnavailable} unavailable / ${c.historyNotRequested} not requested · ${r.stats.ms} ms · ${r.stats.coingeckoCalls} CoinGecko calls · ${r.stats.rpcCalls} RPC calls`);
    check('receipt is live with a number', r.mode === 'live' && /^SR-[0-9A-F]{4}-[0-9A-F]{4}$/.test(r.receiptNo));
    check('total in 4 currencies', CURRENCIES.every((x) => isNum(r.totals[x]) && r.totals[x] > 0), CURRENCIES.map((x) => fmtMoney(r.totals[x], x)).join(' · '));
    check('every holding has a price source', r.holdings.every((h) => ['coingecko', 'dex'].includes(h.source) && isNum(h.value.usd)));
    check('every unpriced token has a reason', r.unpriced.every((u) => typeof u.reason === 'string' && u.reason.length > 5));
    for (const d of [30, 90]) {
      const w = whatIf(r, d, 'usd');
      check(`what-if ${d} days`, w.ok && isNum(w.mix.pct) && w.sol && w.spyx && w.points.length === d + 1,
        w.ok ? `mix ${fmtPct(w.mix.pct)} · SOL ${fmtPct(w.sol?.pct)} · SPYx ${fmtPct(w.spyx?.pct)} · ${w.includedCount} in, ${w.excluded.length} left out, covers ${w.coveragePct.toFixed(1)}%` : w.reason);
    }
    check('evidence lists CoinGecko and Solana sources', r.evidence.some((x) => x.source === 'CoinGecko API') && r.evidence.filter((x) => x.source === 'Solana RPC').length === 3 && r.evidence.every((x) => !/api_key|x-cg/i.test(x.url)));
    check('card svg', cardSvg(r, { ccy: 'idr', privacy: 'hidden' }).includes('Wallet hidden'));
    await new Promise((res) => setTimeout(res, 2000));
  }
  check('no rate limit hit', !cg.isHalted() && !rpc.isHalted());
} catch (e) {
  fail++;
  console.log(`FAIL  ${e instanceof RateLimitError ? `RATE LIMITED (429) by ${e.who}: stopped, not retrying` : e.message}`);
}
console.log(`\nsmoke: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
