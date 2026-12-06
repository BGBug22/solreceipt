import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtSmallSum, fmtMoney, fmtPrice, fmtAmount, fmtPct, shortAddr, addrLabel, checkAddress, base58Decode, receiptRows, whatIf, whatIfSentence, chartSvg, cardSvg, CURRENCIES } from '../web/lib.js';

const ADDR = 'AqoDUh5CkXjYUmdY7fLwS7jZaqk5MmgKQa9tcWXZvKXX';
// 91 dates: 2026-09-07 .. 2026-12-06
const dates = Array.from({ length: 91 }, (_, i) => new Date(Date.UTC(2026, 8, 7) + i * 86_400_000).toISOString().slice(0, 10));
const flat = (v, from = 0) => Object.fromEntries(dates.slice(from).map((d) => [d, v]));
const ramp = (a, b) => Object.fromEntries(dates.map((d, i) => [d, a + ((b - a) * i) / 90]));
const val = (amount, usd, fx) => ({ usd: amount * usd, eur: amount * usd * fx.eur, idr: amount * usd * fx.idr, jpy: amount * usd * fx.jpy });
const price = (usd, fx) => ({ usd, eur: usd * fx.eur, idr: usd * fx.idr, jpy: usd * fx.jpy });

function sample() {
  const fx = { usd: 1, eur: 0.9, idr: 18000, jpy: 160 };
  const solU = ramp(100, 60); // SOL fell from 100 to 60
  const sol = { usd: solU, eur: Object.fromEntries(dates.map((d) => [d, solU[d] * 0.9])), idr: Object.fromEntries(dates.map((d) => [d, solU[d] * 18000])), jpy: Object.fromEntries(dates.map((d) => [d, solU[d] * 160])) };
  const holdings = [
    { kind: 'token', mint: 'OLD', symbol: 'OLD', amount: 100, price: price(2, fx), value: val(100, 2, fx), source: 'coingecko' },
    { kind: 'native', mint: null, symbol: 'SOL', amount: 1, price: price(60, fx), value: val(1, 60, fx), source: 'coingecko' },
    { kind: 'token', mint: 'NEW45', symbol: 'NEW45', amount: 10, price: price(5, fx), value: val(10, 5, fx), source: 'dex' },
    { kind: 'token', mint: 'NEW10', symbol: 'NEW10', amount: 10, price: price(1, fx), value: val(10, 1, fx), source: 'coingecko' },
    { kind: 'token', mint: 'NOHIST', symbol: 'NOHIST', amount: 1, price: price(3, fx), value: val(1, 3, fx), source: 'coingecko' },
    { kind: 'token', mint: 'DUST', symbol: 'DUST', amount: 1, price: price(0.001, fx), value: val(1, 0.001, fx), source: 'coingecko' },
  ];
  const totals = {}; for (const c of CURRENCIES) totals[c] = holdings.reduce((s, h) => s + h.value[c], 0);
  return {
    address: ADDR, generatedAt: '2026-12-06T11:30:00.000Z', receiptNo: 'SR-AAAA-BBBB', mode: 'snapshot', fx, totals, holdings,
    unpriced: [{ symbol: 'SPAM', mint: 'SPAM', amount: 5, reason: 'no price on CoinGecko' }], counts: { nfts: 2, notChecked: 0, tokenAccounts: 9 },
    solPrice: price(60, fx), spyxPrice: price(700, fx),
    history: { dates, sol, spyx: { usd: ramp(770, 700) }, tokens: {
      OLD: { via: 'market', firstDate: dates[0], lastDate: dates[90], usd: flat(1) },             // doubled: 1 -> 2
      NEW45: { via: 'dex', firstDate: dates[45], lastDate: dates[90], usd: flat(4, 45) },          // 45 days old
      NEW10: { via: 'market', firstDate: dates[80], lastDate: dates[90], usd: flat(1, 80) },       // 10 days old
      NOHIST: { unavailable: 'CoinGecko HTTP 404', usd: {} },
    } },
  };
}

test('money formatting per currency', () => {
  assert.equal(fmtMoney(1234.5, 'usd'), '$1,234.50');
  assert.equal(fmtMoney(1234.5, 'eur'), '€1,234.50');
  assert.equal(fmtMoney(1101924.4, 'idr'), 'Rp 1,101,924');
  assert.equal(fmtMoney(9632.6, 'jpy'), '¥9,633');
  assert.equal(fmtMoney(-5, 'usd'), '-$5.00');
  assert.equal(fmtMoney(2.5e9, 'jpy', { compact: true }), '¥2.50B');
  assert.equal(fmtMoney(null, 'usd'), 'unavailable');
  assert.equal(fmtMoney(NaN, 'idr'), 'unavailable');
});
test('price, amount and percent formatting', () => {
  assert.equal(fmtSmallSum(0.0004, 'usd'), 'under $0.01');
  assert.equal(fmtSmallSum(0.2, 'idr'), 'under Rp 1');
  assert.equal(fmtSmallSum(10.4, 'idr'), 'Rp 10');
  assert.equal(fmtSmallSum(0, 'usd'), '$0.00');
  assert.equal(fmtSmallSum(null, 'usd'), 'unavailable');
  assert.equal(fmtPrice(0.00001234, 'usd'), '$0.0000123');
  assert.equal(fmtPrice(726.66, 'usd'), '$726.66');
  assert.equal(fmtPrice(3785.4, 'idr'), 'Rp 3,785');
  assert.equal(fmtPrice(undefined, 'usd'), 'unavailable');
  assert.equal(fmtAmount(77860.4), '77,860');
  assert.equal(fmtAmount(1.5), '1.50');
  assert.equal(fmtAmount(2_500_000), '2.50M');
  assert.equal(fmtPct(12.345), '+12.3%');
  assert.equal(fmtPct(-41.06), '-41.1%');
  assert.equal(fmtPct(null), 'unavailable');
});
test('address helpers', () => {
  assert.equal(shortAddr(ADDR), 'AqoD…vKXX');
  assert.equal(addrLabel(ADDR, 'hidden'), 'Wallet hidden');
  assert.equal(addrLabel(ADDR, 'full'), ADDR);
  assert.equal(base58Decode(ADDR).length, 32);
  assert.equal(base58Decode('11111111111111111111111111111111').length, 32);
});
test('address validation gives friendly messages', () => {
  assert.deepEqual(checkAddress(`  ${ADDR} `), { ok: true, address: ADDR });
  assert.equal(checkAddress('11111111111111111111111111111111').ok, true);
  assert.match(checkAddress('').message, /Paste a Solana wallet address/);
  assert.match(checkAddress('0x52908400098527886E0F7030069857D2E4169EE7').message, /Ethereum/);
  assert.match(checkAddress('bagus.sol').message, /not supported yet/);
  assert.match(checkAddress('AqoDUh5CkXjYUmdY7fLwS7jZaqk5MmgKQa9tcWXZvKX0').message, /no 0, O, I or l/);
  assert.match(checkAddress('abc').message, /32 to 44 characters/);
  assert.equal(checkAddress('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz').ok, false); // right alphabet, wrong byte length
});

test('receipt rows: top holdings, dust and unpriced summarised, shares add up', () => {
  const r = sample();
  const { rows, other, total } = receiptRows(r, 'usd');
  assert.deepEqual(rows.map((x) => x.symbol), ['OLD', 'SOL', 'NEW45', 'NEW10', 'NOHIST']);
  assert.equal(other.smallCount, 1);
  assert.ok(Math.abs(other.smallValue - 0.001) < 1e-12);
  assert.equal(other.unpricedCount, 1);
  assert.ok(Math.abs(rows.reduce((s, x) => s + x.share, 0) + other.smallShare - 100) < 1e-9);
  assert.ok(Math.abs(total - 323.001) < 1e-9);
  const two = receiptRows(r, 'idr', 2);
  assert.equal(two.rows.length, 2);
  assert.equal(two.other.smallCount, 4);
  assert.equal(two.rows[0].valueCcy, 200 * 18000);
});
test('receipt rows never print more than 12 lines', () => {
  const r = sample();
  r.holdings = Array.from({ length: 30 }, (_, i) => ({ kind: 'token', mint: `M${i}`, symbol: `T${i}`, amount: 1, price: { usd: 30 - i }, value: { usd: 30 - i } }));
  r.totals = { usd: r.holdings.reduce((s, h) => s + h.value.usd, 0) };
  const { rows, other } = receiptRows(r, 'usd');
  assert.equal(rows.length, 12);
  assert.equal(other.smallCount, 18);
});

test('what-if 30 days: math against SOL and SPYx', () => {
  const r = sample();
  const w = whatIf(r, 30, 'usd');
  assert.equal(w.ok, true);
  assert.equal(w.startDate, dates[60]);
  // included: OLD (100 x 1), SOL (1 x sol@60), NEW45 (10 x 4); NEW10, NOHIST and DUST are left out
  const sol60 = 100 + (-40 * 60) / 90;
  const then = 100 + sol60 + 40;
  assert.ok(Math.abs(w.mix.then - then) < 1e-9);
  assert.ok(Math.abs(w.mix.now - (200 + 60 + 50)) < 1e-9);
  assert.ok(Math.abs(w.sol.now - (then / sol60) * 60) < 1e-9);
  const spy60 = 770 + (-70 * 60) / 90;
  assert.ok(Math.abs(w.spyx.now - (then / spy60) * 700) < 1e-9);
  assert.equal(w.sol.then, w.mix.then);
  assert.equal(w.points.length, 31);
  assert.ok(Math.abs(w.points[0].mix - then) < 1e-9 && Math.abs(w.points[0].sol - then) < 1e-9 && Math.abs(w.points[0].spyx - then) < 1e-9);
  assert.ok(Math.abs(w.points[30].mix - w.mix.now) < 1e-9);
  assert.equal(w.best, 'mix');
  assert.deepEqual(w.excluded.map((e) => e.symbol), ['NEW10', 'NOHIST', 'DUST']);
});
test('token younger than 90 days is left out of the 90-day what-if, with the reason shown', () => {
  const r = sample();
  const w = whatIf(r, 90, 'usd');
  assert.equal(w.ok, true);
  assert.deepEqual(w.included, ['OLD', 'SOL']);
  const by = Object.fromEntries(w.excluded.map((e) => [e.symbol, e.reason]));
  assert.match(by.NEW45, new RegExp(`no price 90 days ago: its price history starts ${dates[45]}`));
  assert.match(by.NEW10, new RegExp(`its price history starts ${dates[80]}`));
  assert.match(by.NOHIST, /price history unavailable \(CoinGecko HTTP 404\)/);
  assert.match(by.DUST, /small holding, not compared/);
  // the young token contributes nothing to either side: no invented start price
  assert.ok(Math.abs(w.mix.then - (100 + 100)) < 1e-9);
  assert.ok(Math.abs(w.mix.now - (200 + 60)) < 1e-9);
  assert.ok(Math.abs(w.coveragePct - (260 / 323.001) * 100) < 1e-9);
  // same token is included once the window is shorter than its age
  assert.ok(whatIf(r, 30, 'usd').included.includes('NEW45'));
  assert.ok(!whatIf(r, 60, 'usd').included.includes('NEW45'));
});
test('token younger than 30 days is left out of every window', () => {
  const r = sample();
  for (const d of [30, 60, 90]) assert.ok(whatIf(r, d, 'usd').excluded.some((e) => e.symbol === 'NEW10' && /history starts/.test(e.reason)));
});
test('what-if in other currencies uses the exchange rate of each day', () => {
  const r = sample();
  const usd = whatIf(r, 90, 'usd'), idr = whatIf(r, 90, 'idr');
  assert.ok(Math.abs(idr.mix.then - usd.mix.then * 18000) < 1e-6);
  assert.ok(Math.abs(idr.mix.pct - usd.mix.pct) < 1e-9); // constant FX in the sample
  r.history.sol.idr = Object.fromEntries(dates.map((d, i) => [d, r.history.sol.usd[d] * (i === 0 ? 15000 : 18000)]));
  const moved = whatIf(r, 90, 'idr');
  assert.ok(Math.abs(moved.mix.then - usd.mix.then * 15000) < 1e-6);
  assert.ok(moved.mix.pct > usd.mix.pct);
});
test('what-if reports unavailable instead of guessing', () => {
  const r = sample();
  assert.equal(whatIf({ ...r, history: null }, 30, 'usd').ok, false);
  assert.match(whatIf({ ...r, history: { ...r.history, dates: dates.slice(-20) } }, 30, 'usd').reason, /Only 19 days/);
  const noSpy = whatIf({ ...r, history: { ...r.history, spyx: {} } }, 30, 'usd');
  assert.equal(noSpy.ok, true); assert.equal(noSpy.spyx, null);
  assert.match(whatIfSentence(noSpy, 'usd'), /SPYx comparison is unavailable/);
  const only = { ...r, holdings: r.holdings.filter((h) => h.symbol === 'NEW10') };
  const none = whatIf(only, 30, 'usd');
  assert.equal(none.ok, false); assert.match(none.reason, /None of the priced holdings/);
});
test('gaps: forward-fills up to 3 days, stale history is reported', () => {
  const r = sample();
  delete r.history.tokens.OLD.usd[dates[60]]; delete r.history.tokens.OLD.usd[dates[59]];
  assert.ok(whatIf(r, 30, 'usd').included.includes('OLD'));
  r.history.tokens.OLD = { via: 'market', firstDate: dates[0], lastDate: dates[40], usd: Object.fromEntries(dates.slice(0, 41).map((d) => [d, 1])) };
  const w = whatIf(r, 30, 'usd');
  assert.match(w.excluded.find((e) => e.symbol === 'OLD').reason, new RegExp(`its price history stops ${dates[40]}`));
});
test('sentence, chart and card are built from the same numbers', () => {
  const r = sample();
  const w = whatIf(r, 30, 'idr');
  const s = whatIfSentence(w, 'idr');
  assert.ok(s.includes(fmtMoney(w.mix.now, 'idr')) && s.includes(fmtPct(w.sol.pct)) && s.includes('S&P 500'));
  const svg = chartSvg(w, 'idr');
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  assert.equal((svg.match(/data-line=/g) || []).length, 3);
  assert.ok(!svg.includes('NaN'));
  const card = cardSvg(r, { ccy: 'jpy', privacy: 'short', days: 30 });
  assert.ok(card.includes('AqoD…vKXX') && card.includes(fmtMoney(r.totals.jpy, 'jpy')) && card.includes('Data by CoinGecko API') && card.includes('SR-AAAA-BBBB'));
  assert.ok(!card.includes(ADDR) && !card.includes('NaN') && !card.includes('undefined'));
  const hidden = cardSvg(r, { ccy: 'usd', privacy: 'hidden', days: 90 });
  assert.ok(hidden.includes('Wallet hidden') && !hidden.includes('BLZa'));
  assert.ok(cardSvg({ ...r, holdings: [{ ...r.holdings[0], symbol: '<b>&x' }] }, {}).includes('&lt;b&gt;&amp;x'));
});
