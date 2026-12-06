import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDemo, DEMO_FILES } from '../scripts/build-demo.mjs';
import { ROOT, SNAPSHOT_PATH } from '../src/config.js';
import { EXAMPLES } from '../src/examples.js';
import { whatIf, receiptRows, cardSvg } from '../web/lib.js';

test('static Live Demo: built from the snapshot, no API calls, no key, same code as web/', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solreceipt-demo-'));
  const out = await buildDemo(dir);
  const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  assert.equal(out.wallets, EXAMPLES.length);
  assert.equal(out.capturedAt, snap.capturedAt);
  const health = JSON.parse(fs.readFileSync(path.join(dir, 'demo-data', 'health.json'), 'utf8'));
  assert.equal(health.mode, 'snapshot'); assert.equal(health.static, true); assert.equal(health.examples.length, EXAMPLES.length);
  for (const e of EXAMPLES) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'demo-data', `receipt-${e.address}.json`), 'utf8'));
    assert.equal(r.address, e.address); assert.equal(r.mode, 'snapshot'); assert.equal(r.generatedAt, snap.capturedAt);
    assert.ok(r.totals.usd > 0 && r.totals.idr > 0 && r.totals.eur > 0 && r.totals.jpy > 0);
    assert.ok(receiptRows(r, 'jpy').rows.length >= 3);
    for (const d of [30, 60, 90]) assert.equal(whatIf(r, d, 'eur').ok, true);
    assert.match(cardSvg(r, { ccy: 'idr', privacy: 'hidden', days: 90 }), /Wallet hidden/);
  }
  for (const f of DEMO_FILES) assert.deepEqual(fs.readFileSync(path.join(dir, f)), fs.readFileSync(path.join(ROOT, 'web', f)), `${f} is identical to web/`);
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.match(html, /<meta name="solreceipt-data" content="static">/);
  assert.ok(fs.existsSync(path.join(dir, '.nojekyll')));
  const all = fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.ok(!new RegExp('C' + 'G-[A-Za-z0-9]{8,}|x-cg-pro-api-' + 'key|x_cg_pro_api_' + 'key').test(all), 'no key or key header in the demo');
  const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  assert.ok(!/https?:\/\/[^'"`\s]*(coingecko\.com\/api\/v3|solana\.com)/.test(app), 'page code calls no external API');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('committed docs/ matches a fresh build', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solreceipt-demo-'));
  await buildDemo(dir);
  const list = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile() && !String(f).startsWith('screenshots')).map(String).sort();
  const docs = path.join(ROOT, 'docs');
  assert.deepEqual(list(docs), list(dir));
  for (const f of list(dir)) assert.deepEqual(fs.readFileSync(path.join(docs, f)), fs.readFileSync(path.join(dir, f)), f);
  fs.rmSync(dir, { recursive: true, force: true });
});
