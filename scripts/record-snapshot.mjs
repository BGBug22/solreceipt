// Records, for the example wallets, every Solana RPC and CoinGecko response one receipt needs into data/snapshot.json.
// Needs COINGECKO_API_KEY in the environment. The key is never written: only response bodies are stored.
import fs from 'node:fs';
import { getConfig, loadDotEnv, SNAPSHOT_PATH } from '../src/config.js';
import { createLiveClient, cacheKey, ApiError } from '../src/coingecko.js';
import { createLiveRpc } from '../src/solana.js';
import { buildReceipt } from '../src/receipt.js';
import { EXAMPLES } from '../src/examples.js';

loadDotEnv();
const cfg = getConfig();
if (!cfg.apiKey) { console.error('COINGECKO_API_KEY is not set'); process.exit(1); }
const live = createLiveClient(cfg), rpcLive = createLiveRpc(cfg);
const coingecko = {}, wallets = {};
const slim = (path, data) => {
  if (path.endsWith('/market_chart')) return { prices: data.prices };
  if (path.includes('/ohlcv/')) return { data: { attributes: { ohlcv_list: data.data.attributes.ohlcv_list.map((c) => c.slice(0, 2)) } } };
  if (path.includes('/tokens/multi/')) return { data: (data.data || []).map((d) => ({ attributes: (({ address, name, symbol, image_url, coingecko_coin_id, price_usd, total_reserve_in_usd }) => ({ address, name, symbol, image_url, coingecko_coin_id, price_usd, total_reserve_in_usd }))(d.attributes), relationships: { top_pools: { data: (d.relationships?.top_pools?.data || []).slice(0, 1) } } })) };
  return data;
};
const cg = { ...live, get: async (path, params = {}, o) => {
  try { const res = await live.get(path, params, o); coingecko[cacheKey(path, params)] = { fetchedAt: res.fetchedAt, data: slim(path, res.data) }; return res; }
  catch (e) { if (e instanceof ApiError) coingecko[cacheKey(path, params)] = { error: { status: e.status, detail: '' } }; throw e; }
} };
const rpc = { ...rpcLive,
  getBalance: async (a) => { const r = await rpcLive.getBalance(a); (wallets[a] ||= { tokens: {} }).balance = r; return r; },
  getTokenAccounts: async (a, p) => { const r = await rpcLive.getTokenAccounts(a, p); (wallets[a] ||= { tokens: {} }).tokens[p] = r; return r; } };
let capturedAt = null;
for (const e of EXAMPLES) {
  const r = await buildReceipt({ cg, rpc, address: e.address });
  capturedAt = r.generatedAt;
  console.log(`${e.label}: ${r.counts.tokenAccounts} token accounts, ${r.counts.priced} priced, ${r.counts.unpriced} unpriced, ${r.stats.coingeckoCalls} CoinGecko calls, ${r.stats.ms} ms`);
  await new Promise((res) => setTimeout(res, 1500));
}
const snap = { capturedAt, baseUrl: cfg.baseUrl, rpcHost: rpcLive.host, note: 'Recorded Solana RPC and CoinGecko API responses for the example wallets (slimmed to the fields SolReceipt reads). No credentials.', coingecko, wallets };
fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snap));
console.log(`snapshot: ${Object.keys(coingecko).length} CoinGecko responses, ${Object.keys(wallets).length} wallets, ${fs.statSync(SNAPSHOT_PATH).size} bytes, captured ${capturedAt}`);
