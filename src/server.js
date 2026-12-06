// Tiny dependency-free HTTP server: JSON API + static page. Read-only: it never asks for a wallet connection.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SNAPSHOT_PATH } from './config.js';
import { createLiveClient, createSnapshotClient, RateLimitError } from './coingecko.js';
import { createLiveRpc, createSnapshotRpc } from './solana.js';
import { buildReceipt } from './receipt.js';
import { EXAMPLES } from './examples.js';
import { checkAddress } from '../web/lib.js';

const WEB = path.join(ROOT, 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };

export function loadSnapshot(file = SNAPSHOT_PATH) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
export function makeClients(cfg) {
  if (cfg.mode === 'live') return { cg: createLiveClient(cfg), rpc: createLiveRpc(cfg) };
  const snap = loadSnapshot();
  return { cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), snapshot: snap };
}

export function createApp(cfg, clients = makeClients(cfg), { receiptTtlMs = 60_000 } = {}) {
  const { cg, rpc } = clients;
  const memo = new Map(); // address -> { at, promise }
  const examples = cg.mode === 'snapshot' && clients.snapshot ? EXAMPLES.filter((e) => clients.snapshot.wallets?.[e.address]) : EXAMPLES;
  const getReceipt = (address) => {
    const hit = memo.get(address);
    if (hit && Date.now() - hit.at < receiptTtlMs) return hit.promise;
    const promise = buildReceipt({ cg, rpc, address });
    memo.set(address, { at: Date.now(), promise });
    promise.catch(() => { if (memo.get(address)?.promise === promise) memo.delete(address); });
    if (memo.size > 200) memo.delete(memo.keys().next().value);
    return promise;
  };
  const send = (res, code, body, type = MIME['.json'], extra = {}) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(code, { 'content-type': type, 'content-length': buf.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra });
    res.end(buf);
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
    try {
      if (p === '/api/health') return send(res, 200, { ok: true, app: 'SolReceipt', mode: cg.mode, capturedAt: cg.capturedAt || null, examples, attribution: 'Data by CoinGecko API' });
      if (p === '/api/receipt') {
        const chk = checkAddress(url.searchParams.get('address'));
        if (!chk.ok) return send(res, 400, { error: chk.message });
        if (cg.mode === 'snapshot' && !examples.some((e) => e.address === chk.address))
          return send(res, 404, { error: 'Demo mode has no API key, so only the example wallets can be shown. Run SolReceipt with a CoinGecko API key to look up any wallet.' });
        return send(res, 200, await getReceipt(chk.address));
      }
      if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    } catch (e) {
      if (e instanceof RateLimitError) return send(res, 429, { error: `${e.who} is rate-limiting requests right now. SolReceipt stopped instead of retrying. Please wait a minute and try again.` });
      if (e.status === 400) return send(res, 400, { error: e.message });
      return send(res, 502, { error: `Could not build the receipt: ${e.message}` });
    }
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const file = path.normalize(path.join(WEB, rel));
    if (!file.startsWith(WEB + path.sep)) return send(res, 403, { error: 'forbidden' });
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
    });
  }
  return { handle, getReceipt, clients, examples };
}

export function startServer(cfg, { host = '127.0.0.1' } = {}) {
  const app = createApp(cfg);
  const server = http.createServer((req, res) => { app.handle(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch {} }); });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, host, () => resolve({ server, app, url: `http://${host}:${server.address().port}` }));
  });
}
