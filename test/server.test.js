import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createApp, loadSnapshot } from '../src/server.js';
import { createSnapshotClient } from '../src/coingecko.js';
import { createSnapshotRpc } from '../src/solana.js';
import { getConfig, loadDotEnv, ROOT } from '../src/config.js';
import { EXAMPLES } from '../src/examples.js';
import { main, renderText } from '../src/cli.js';
import { buildReceipt } from '../src/receipt.js';

const snap = loadSnapshot();
const clients = () => ({ cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), snapshot: snap });
async function withServer(fn) {
  const app = createApp({ mode: 'snapshot' }, clients());
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((r) => server.close(r)); }
}

test('config: no key means snapshot mode; .env values never override real env', () => {
  assert.equal(getConfig({}).mode, 'snapshot');
  assert.equal(getConfig({ COINGECKO_API_KEY: 'k' }).mode, 'live');
  assert.equal(getConfig({ COINGECKO_API_KEY: 'k', SOLRECEIPT_SNAPSHOT: '1' }).mode, 'snapshot');
  assert.equal(getConfig({}).rpcUrl, 'https://api.mainnet-beta.solana.com');
  assert.equal(getConfig({ COINGECKO_BASE_URL: 'https://x/y/' }).baseUrl, 'https://x/y');
  const tmp = path.join(ROOT, 'test', '.tmp-env'); fs.writeFileSync(tmp, 'A=1\n# c\nB="two"\nC=\n');
  try { assert.deepEqual(loadDotEnv(tmp, { A: 'real' }), { A: 'real', B: 'two', C: '' }); } finally { fs.unlinkSync(tmp); }
  const ex = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(ex, /^COINGECKO_API_KEY=\s*$/m); assert.match(ex, /^SOLANA_RPC_URL=https:\/\/api\.mainnet-beta\.solana\.com$/m);
});
test('server: health, receipt, friendly errors, static files', async () => {
  await withServer(async (base) => {
    const h = await (await fetch(`${base}/api/health`)).json();
    assert.equal(h.mode, 'snapshot'); assert.equal(h.examples.length, 3); assert.equal(h.capturedAt, snap.capturedAt); assert.equal(h.attribution, 'Data by CoinGecko API');
    const res = await fetch(`${base}/api/receipt?address=${EXAMPLES[0].address}`);
    assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store');
    const r = await res.json();
    assert.equal(r.address, EXAMPLES[0].address); assert.ok(r.totals.usd > 0 && r.totals.idr > r.totals.usd); assert.equal(r.history.dates.length, 91);
    const bad = await fetch(`${base}/api/receipt?address=0x52908400098527886E0F7030069857D2E4169EE7`);
    assert.equal(bad.status, 400); assert.match((await bad.json()).error, /Ethereum/);
    assert.equal((await fetch(`${base}/api/receipt`)).status, 400);
    const other = await fetch(`${base}/api/receipt?address=11111111111111111111111111111111`);
    assert.equal(other.status, 404); assert.match((await other.json()).error, /only the example wallets/);
    assert.equal((await fetch(`${base}/api/nope`)).status, 404);
    assert.equal((await fetch(`${base}/api/health`, { method: 'POST' })).status, 405);
    const page = await fetch(`${base}/`); assert.equal(page.status, 200); assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text(); assert.ok(html.includes('Powered by CoinGecko API') && html.includes('never asks for a wallet connection'));
    for (const f of ['app.js', 'lib.js', 'style.css']) assert.equal((await fetch(`${base}/${f}`)).status, 200);
    assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/..%2f.env.example`)).status, 404);
  });
});
test('CLI: text receipt in each currency, flags, friendly errors', async () => {
  const r = await buildReceipt({ ...clients(), address: EXAMPLES[0].address });
  const idr = renderText(r, 'idr', 90);
  assert.ok(idr.includes('S O L R E C E I P T') && idr.includes('TOTAL') && idr.includes('Rp ') && idr.includes('WHAT IF, last 90 days') && idr.includes('100% SPYx') && idr.includes('Data by CoinGecko API') && idr.includes('Not a transaction history'));
  assert.ok(idr.split('\n').every((l) => l.length <= 80));
  assert.ok(renderText(r, 'jpy', 30).includes('¥') && renderText(r, 'eur', 30).includes('€'));
  const run = async (args) => { const out = [], err = []; const prev = { k: process.env.COINGECKO_API_KEY, s: process.env.SOLRECEIPT_SNAPSHOT }; process.env.SOLRECEIPT_SNAPSHOT = '1'; try { return { code: await main(args, { out: (s) => out.push(s), err: (s) => err.push(s) }), out: out.join('\n'), err: err.join('\n') }; } finally { if (prev.s === undefined) delete process.env.SOLRECEIPT_SNAPSHOT; else process.env.SOLRECEIPT_SNAPSHOT = prev.s; } };
  assert.equal((await run([])).code, 0);
  assert.match((await run(['examples'])).out, /Example wallet A/);
  const ok = await run([EXAMPLES[1].address, '--currency', 'eur', '--days', '90']); assert.equal(ok.code, 0); assert.ok(ok.out.includes('€') && ok.out.includes('last 90 days'));
  const js = await run([EXAMPLES[2].address, '--json']); assert.equal(JSON.parse(js.out).address, EXAMPLES[2].address);
  assert.match((await run([EXAMPLES[0].address, '--currency', 'btc'])).err, /Unknown currency/);
  assert.match((await run([EXAMPLES[0].address, '--days', '7'])).err, /Unknown period/);
  assert.match((await run(['abc'])).err, /32 to 44 characters/);
  const demo = await run(['11111111111111111111111111111111']); assert.equal(demo.code, 3); assert.match(demo.err, /only the example wallets/);
});
