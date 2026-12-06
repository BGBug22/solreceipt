// Builds the static Live Demo in docs/ (GitHub Pages) from the recorded snapshot in data/snapshot.json.
// The demo is the same page code as web/, reading pre-built receipt JSON instead of the local JSON API:
// no API call and no API key ever reach the browser.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SNAPSHOT_PATH } from '../src/config.js';
import { createSnapshotClient } from '../src/coingecko.js';
import { createSnapshotRpc } from '../src/solana.js';
import { buildReceipt } from '../src/receipt.js';
import { EXAMPLES } from '../src/examples.js';

export const DEMO_FILES = ['app.js', 'lib.js', 'style.css'];
const META_API = '<meta name="solreceipt-data" content="api">';
const TITLE = '<title>SolReceipt — your Solana wallet as a receipt</title>';

export async function buildDemo(outDir = path.join(ROOT, 'docs')) {
  const web = path.join(ROOT, 'web');
  const data = path.join(outDir, 'demo-data');
  const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  fs.rmSync(data, { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
  const examples = EXAMPLES.filter((e) => snap.wallets?.[e.address]);
  const write = (name, obj) => fs.writeFileSync(path.join(data, name), JSON.stringify(obj));
  write('health.json', { ok: true, app: 'SolReceipt', mode: 'snapshot', static: true, capturedAt: snap.capturedAt, examples, attribution: 'Data by CoinGecko API' });
  for (const e of examples) {
    const r = await buildReceipt({ cg: createSnapshotClient(snap), rpc: createSnapshotRpc(snap), address: e.address });
    r.stats.ms = 0; // replayed from the snapshot: no network time, and the build stays byte-for-byte reproducible
    write(`receipt-${e.address}.json`, r);
  }
  for (const f of DEMO_FILES) fs.copyFileSync(path.join(web, f), path.join(outDir, f));
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  if (!html.includes(META_API) || !html.includes(TITLE)) throw new Error('web/index.html: data-source meta tag or title not found');
  fs.writeFileSync(path.join(outDir, 'index.html'), html
    .replace(META_API, '<meta name="solreceipt-data" content="static">')
    .replace(TITLE, '<title>SolReceipt — your Solana wallet as a receipt (Live Demo, snapshot data)</title>'));
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
  return { capturedAt: snap.capturedAt, wallets: examples.length, files: fs.readdirSync(data).length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const r = await buildDemo();
  console.log(`demo: ${r.files} data files, ${r.wallets} example wallets, snapshot captured ${r.capturedAt}`);
}
