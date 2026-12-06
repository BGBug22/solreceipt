// SolReceipt shared logic: pure functions used by the server, the CLI, the tests and the browser.
// No network, no DOM, no dependencies.

export const CURRENCIES = ['usd', 'eur', 'idr', 'jpy'];
export const CCY = {
  usd: { code: 'USD', symbol: '$', decimals: 2, name: 'US dollar' },
  eur: { code: 'EUR', symbol: '€', decimals: 2, name: 'Euro' },
  idr: { code: 'IDR', symbol: 'Rp', decimals: 0, name: 'Indonesian rupiah', space: true },
  jpy: { code: 'JPY', symbol: '¥', decimals: 0, name: 'Japanese yen' },
};
export const WINDOWS = [30, 60, 90];
export const RECEIPT_ROWS = 12;
export const DUST_USD = 0.01; // holdings worth less than one US cent are summarised, not printed line by line
export const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function fixed(x, d) { const [i, f] = Math.abs(x).toFixed(d).split('.'); return group(i) + (f ? `.${f}` : ''); }

/** Money in the chosen currency. Missing data is shown as "unavailable", never as 0. */
export function fmtMoney(x, ccy = 'usd', { compact = false } = {}) {
  if (!isNum(x)) return 'unavailable';
  const c = CCY[ccy] || CCY.usd;
  const sign = x < 0 ? '-' : '';
  const pre = sign + c.symbol + (c.space ? ' ' : '');
  const a = Math.abs(x);
  if (compact && a >= 1e6) {
    const units = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']];
    for (const [v, u] of units) if (a >= v) return `${pre}${(a / v).toFixed(a / v >= 100 ? 0 : a / v >= 10 ? 1 : 2)}${u}`;
  }
  return pre + fixed(a, c.decimals);
}

/** Sum of small holdings: never prints a misleading zero for a positive amount. */
export function fmtSmallSum(x, ccy = 'usd') {
  if (!isNum(x)) return 'unavailable';
  const c = CCY[ccy] || CCY.usd, unit = 10 ** -c.decimals;
  if (x > 0 && x < unit / 2) return `under ${fmtMoney(unit, ccy)}`;
  return fmtMoney(x, ccy);
}

/** Unit price: keeps enough digits for very cheap tokens. */
export function fmtPrice(x, ccy = 'usd') {
  if (!isNum(x)) return 'unavailable';
  const c = CCY[ccy] || CCY.usd;
  const pre = c.symbol + (c.space ? ' ' : '');
  const a = Math.abs(x);
  if (a === 0) return `${pre}0`;
  const min = c.decimals === 0 ? 100 : 1;
  if (a >= min) return pre + fixed(a, c.decimals);
  return pre + Number(a.toPrecision(3)).toString().replace(/e-(\d+)/, (m, e) => `e-${e}`);
}

export function fmtAmount(x) {
  if (!isNum(x)) return 'unavailable';
  const a = Math.abs(x);
  if (a >= 1e9) return `${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(x / 1e6).toFixed(2)}M`;
  if (a >= 1000) return fixed(x, 0);
  if (a >= 1) return fixed(x, 2);
  if (a === 0) return '0';
  return Number(a.toPrecision(3)).toString();
}

export function fmtPct(x, { sign = true, digits = 1 } = {}) {
  if (!isNum(x)) return 'unavailable';
  const s = x > 0 && sign ? '+' : x < 0 ? '-' : '';
  return `${s}${Math.abs(x).toFixed(digits)}%`;
}

export const shortAddr = (a, n = 4) => (typeof a === 'string' && a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : String(a || ''));
export function addrLabel(address, privacy = 'short') {
  if (privacy === 'hidden') return 'Wallet hidden';
  return privacy === 'full' ? address : shortAddr(address);
}

// ---- Solana address validation (base58, 32 bytes) ----
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Decode(s) {
  if (typeof s !== 'string' || !s.length) return null;
  const bytes = [];
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) return null;
    let carry = v;
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (let i = 0; i < s.length && s[i] === '1'; i++) bytes.push(0);
  return bytes.reverse();
}
/** Returns { ok, address } or { ok:false, message } with a plain-language message. */
export function checkAddress(input) {
  const a = String(input || '').trim();
  if (!a) return { ok: false, message: 'Paste a Solana wallet address to print its receipt.' };
  if (/^0x[0-9a-fA-F]{40}$/.test(a)) return { ok: false, message: 'That looks like an Ethereum address (it starts with 0x). SolReceipt reads Solana wallets only.' };
  if (/\.sol$/i.test(a)) return { ok: false, message: 'Names like "name.sol" are not supported yet. Please paste the full wallet address.' };
  if (/[^1-9A-HJ-NP-Za-km-z]/.test(a)) return { ok: false, message: 'A Solana address uses only letters and digits (no 0, O, I or l, no spaces). Please check what you pasted.' };
  if (a.length < 32 || a.length > 44) return { ok: false, message: `A Solana address is 32 to 44 characters long. This one has ${a.length}.` };
  const b = base58Decode(a);
  if (!b || b.length !== 32) return { ok: false, message: 'That is not a valid Solana address. Please copy it again from your wallet app.' };
  return { ok: true, address: a };
}

// ---- Receipt rows ----
/** Top holdings for the paper receipt plus one summary line for everything else. */
export function receiptRows(receipt, ccy = 'usd', maxRows = RECEIPT_ROWS) {
  const total = receipt.totals?.[ccy];
  const all = receipt.holdings || [];
  const big = all.filter((h) => isNum(h.value?.usd) && h.value.usd >= DUST_USD);
  const rows = big.slice(0, maxRows).map((h) => ({ ...h, valueCcy: h.value?.[ccy], priceCcy: h.price?.[ccy], share: isNum(total) && total > 0 && isNum(h.value?.[ccy]) ? (h.value[ccy] / total) * 100 : null }));
  const rest = all.filter((h) => !rows.some((r) => r === h || (r.mint === h.mint && r.kind === h.kind)));
  const restValue = rest.reduce((s, h) => s + (isNum(h.value?.[ccy]) ? h.value[ccy] : 0), 0);
  const unpriced = receipt.unpriced || [];
  const other = {
    smallCount: rest.length, smallValue: rest.length ? restValue : null,
    smallShare: rest.length && isNum(total) && total > 0 ? (restValue / total) * 100 : null,
    unpricedCount: unpriced.length + (receipt.counts?.notChecked || 0),
  };
  return { rows, other, total };
}

// ---- What If ----
const at = (series, date) => (series && isNum(series[date]) ? series[date] : null);
/** Latest known value on or before `date` (forward fill), searching the ordered `dates` list. */
function filled(series, dates, idx) {
  for (let i = idx; i >= 0 && i >= idx - 3; i--) { const v = at(series, dates[i]); if (v !== null) return v; }
  return null;
}

/**
 * "What if" for one period. Takes today's balances, prices them `days` ago and compares with
 * putting that same starting value 100% into SOL or 100% into SPYx.
 * Tokens without a price on the start date are left out and listed in `excluded`. Nothing is guessed.
 */
export function whatIf(receipt, days, ccy = 'usd') {
  const H = receipt.history;
  if (!H || !Array.isArray(H.dates) || H.dates.length < 2) return { ok: false, days, reason: 'Price history is unavailable right now.' };
  const dates = H.dates;
  const last = dates.length - 1; // today (00:00 UTC)
  const i0 = last - days;
  if (i0 < 0) return { ok: false, days, reason: `Only ${last} days of price history are available.` };
  const d0 = dates[i0];
  const solU = H.sol?.usd, solC = H.sol?.[ccy];
  const fxAt = (i) => { const u = filled(solU, dates, i), c = filled(solC, dates, i); return isNum(u) && isNum(c) && u > 0 ? c / u : null; };
  const fxNow = receipt.fx?.[ccy];
  const fx0 = fxAt(i0);
  if (!isNum(fx0) || !isNum(fxNow)) return { ok: false, days, reason: 'Currency history is unavailable right now.' };

  const included = [], excluded = [];
  let pricedUsd = 0;
  for (const h of receipt.holdings || []) {
    if (!isNum(h.value?.usd)) continue;
    pricedUsd += h.value.usd;
    const series = h.kind === 'native' || h.usesSolHistory ? solU : H.tokens?.[h.mint]?.usd;
    const hist = h.kind === 'native' || h.usesSolHistory ? { firstDate: dates[0] } : H.tokens?.[h.mint];
    const p0 = series ? filled(series, dates, i0) : null;
    if (p0 === null) {
      let reason;
      if (!hist) reason = 'small holding, not compared';
      else if (hist.unavailable) reason = `price history unavailable (${hist.unavailable})`;
      else if (hist.firstDate && hist.firstDate > d0) reason = `no price ${days} days ago: its price history starts ${hist.firstDate}`;
      else if (hist.lastDate && hist.lastDate < d0) reason = `no price ${days} days ago: its price history stops ${hist.lastDate}`;
      else reason = `no price around ${d0} (gap in its price history)`;
      excluded.push({ symbol: h.symbol, mint: h.mint || null, valueUsd: h.value.usd, reason });
      continue;
    }
    included.push({ h, series, p0 });
  }
  if (!included.length) return { ok: false, days, startDate: d0, excluded, reason: `None of the priced holdings has a price ${days} days ago.` };

  const thenUsd = included.reduce((s, x) => s + x.h.amount * x.p0, 0);
  const nowUsd = included.reduce((s, x) => s + x.h.value.usd, 0);
  const sol0 = filled(solU, dates, i0), solNow = receipt.solPrice?.usd;
  const spy = H.spyx?.usd, spy0 = spy ? filled(spy, dates, i0) : null, spyNow = receipt.spyxPrice?.usd;
  const mk = (then, now) => ({ then, now, change: now - then, pct: then > 0 ? (now / then - 1) * 100 : null });
  const then = thenUsd * fx0;
  const mix = mk(then, nowUsd * fxNow);
  const sol = isNum(sol0) && isNum(solNow) && sol0 > 0 ? mk(then, (thenUsd / sol0) * solNow * fxNow) : null;
  const spyx = isNum(spy0) && isNum(spyNow) && spy0 > 0 ? mk(then, (thenUsd / spy0) * spyNow * fxNow) : null;

  // daily lines for the chart (same start value for all three)
  const points = [];
  for (let i = i0; i <= last; i++) {
    const isLast = i === last;
    const fx = isLast ? fxNow : fxAt(i);
    let m = 0, ok = isNum(fx);
    for (const x of included) { const p = isLast ? x.h.value.usd / x.h.amount : filled(x.series, dates, i); if (p === null) { ok = false; break; } m += x.h.amount * p; }
    const s = isLast ? solNow : filled(solU, dates, i);
    const y = isLast ? spyNow : (spy ? filled(spy, dates, i) : null);
    points.push({
      date: dates[i],
      mix: ok ? m * fx : null,
      sol: sol && isNum(s) && isNum(fx) ? (thenUsd / sol0) * s * fx : null,
      spyx: spyx && isNum(y) && isNum(fx) ? (thenUsd / spy0) * y * fx : null,
    });
  }
  const best = [['mix', mix], ['sol', sol], ['spyx', spyx]].filter((x) => x[1]).sort((a, b) => b[1].now - a[1].now)[0][0];
  return {
    ok: true, days, ccy, startDate: d0, endDate: dates[last], mix, sol, spyx, best, points,
    includedCount: included.length, included: included.map((x) => x.h.symbol), excluded,
    coveragePct: pricedUsd > 0 ? (nowUsd / pricedUsd) * 100 : null,
  };
}

const NAMES = { mix: 'This wallet', sol: '100% SOL', spyx: '100% SPYx' };
export const lineName = (k) => NAMES[k];
/** One plain sentence describing the result. */
export function whatIfSentence(w, ccy) {
  if (!w.ok) return w.reason;
  const parts = [`${w.days} days ago, what this wallet holds today was worth ${fmtMoney(w.mix.then, ccy)}. Today it is worth ${fmtMoney(w.mix.now, ccy)} (${fmtPct(w.mix.pct)}).`];
  if (w.sol) parts.push(`The same money held only in SOL would be ${fmtMoney(w.sol.now, ccy)} (${fmtPct(w.sol.pct)}).`);
  else parts.push('The SOL comparison is unavailable.');
  if (w.spyx) parts.push(`Held only in SPYx (a token that follows the S&P 500) it would be ${fmtMoney(w.spyx.now, ccy)} (${fmtPct(w.spyx.pct)}).`);
  else parts.push('The SPYx comparison is unavailable.');
  return parts.join(' ');
}

// ---- SVG helpers ----
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = { mix: '#111827', sol: '#7c3aed', spyx: '#0891b2' };
export const lineColor = (k) => COLORS[k];

/** What-if line chart as a standalone SVG string. */
export function chartSvg(w, ccy, { width = 640, height = 300 } = {}) {
  if (!w.ok) return '';
  const keys = ['mix', 'sol', 'spyx'].filter((k) => w[k]);
  const vals = w.points.flatMap((p) => keys.map((k) => p[k]).filter(isNum));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (!(hi > lo)) { hi = lo * 1.01 + 1; lo = lo * 0.99; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const L = 8, R = 8, T = 14, B = 26, W = width - L - R, Hh = height - T - B, n = w.points.length;
  const X = (i) => L + (n > 1 ? (i / (n - 1)) * W : 0), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * Hh;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="What if chart, last ${w.days} days" class="wchart">`;
  for (let g = 0; g <= 3; g++) {
    const v = lo + ((hi - lo) * g) / 3, y = Y(v).toFixed(1);
    out += `<line x1="${L}" x2="${width - R}" y1="${y}" y2="${y}" stroke="#d6d3d1" stroke-width="1" stroke-dasharray="3 4"/>`;
    out += `<text x="${L + 2}" y="${(Y(v) - 4).toFixed(1)}" font-size="11" fill="#78716c" font-family="ui-monospace,Menlo,Consolas,monospace">${esc(fmtMoney(v, ccy, { compact: true }))}</text>`;
  }
  for (const k of keys) {
    let d = '', pen = false;
    w.points.forEach((p, i) => { if (!isNum(p[k])) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[k]).toFixed(1)} `; pen = true; });
    out += `<path d="${d.trim()}" fill="none" stroke="${COLORS[k]}" stroke-width="${k === 'mix' ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round"${k === 'mix' ? '' : ' stroke-dasharray="6 4"'} data-line="${k}"/>`;
    const lastP = w.points[n - 1][k];
    if (isNum(lastP)) out += `<circle cx="${X(n - 1).toFixed(1)}" cy="${Y(lastP).toFixed(1)}" r="4" fill="${COLORS[k]}"/>`;
  }
  out += `<text x="${L}" y="${height - 8}" font-size="11" fill="#78716c" font-family="ui-monospace,Menlo,Consolas,monospace">${esc(w.startDate)}</text>`;
  out += `<text x="${width - R}" y="${height - 8}" font-size="11" fill="#78716c" text-anchor="end" font-family="ui-monospace,Menlo,Consolas,monospace">today</text>`;
  return `${out}</svg>`;
}

/** Shareable receipt card (1080 x 1350) as a standalone SVG string. */
export function cardSvg(receipt, { ccy = 'usd', privacy = 'short', days = 30 } = {}) {
  const Wd = 1080, Hd = 1350, mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace', sans = 'system-ui,-apple-system,Segoe UI,Roboto,sans-serif';
  const { rows, other, total } = receiptRows(receipt, ccy, 5);
  const w = whatIf(receipt, days, ccy);
  const px = 150, pw = Wd - 2 * px, right = px + pw - 48, left = px + 48;
  let zig = `M${px} 150 `;
  const teeth = 26, tw = pw / teeth;
  for (let i = 0; i < teeth; i++) zig += `l${tw / 2} -18 l${tw / 2} 18 `;
  zig += `V1210 `;
  for (let i = 0; i < teeth; i++) zig += `l${-tw / 2} 18 l${-tw / 2} -18 `;
  zig += 'Z';
  const t = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-family="${o.sans ? sans : mono}" font-size="${o.size || 28}" font-weight="${o.bold ? 700 : 400}" fill="${o.fill || '#1c1917'}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.ls ? ` letter-spacing="${o.ls}"` : ''}>${esc(s)}</text>`;
  const dash = (y) => `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" stroke="#a8a29e" stroke-width="2" stroke-dasharray="8 8"/>`;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${Hd}" viewBox="0 0 ${Wd} ${Hd}">`;
  s += `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c3aed"/><stop offset="0.55" stop-color="#2563eb"/><stop offset="1" stop-color="#14b8a6"/></linearGradient></defs>`;
  s += `<rect width="${Wd}" height="${Hd}" fill="url(#bg)"/>`;
  s += `<path d="${zig}" fill="#fffdf7"/>`;
  s += t(Wd / 2, 250, 'SOLRECEIPT', { size: 54, bold: true, anchor: 'middle', ls: 8 });
  s += t(Wd / 2, 296, 'SOLANA WALLET RECEIPT', { size: 24, anchor: 'middle', fill: '#57534e', ls: 4 });
  s += t(Wd / 2, 340, addrLabel(receipt.address, privacy === 'full' ? 'short' : privacy), { size: 24, anchor: 'middle', fill: '#57534e' });
  s += dash(372);
  s += t(left, 424, 'TOTAL', { size: 26, fill: '#57534e', ls: 3 });
  s += t(left, 506, fmtMoney(total, ccy), { size: String(fmtMoney(total, ccy)).length > 16 ? 56 : 72, bold: true });
  s += dash(546);
  let y = 604;
  for (const r of rows) {
    s += t(left, y, String(r.symbol).slice(0, 12), { size: 30, bold: true });
    if (isNum(r.share)) s += t(left + Math.min(String(r.symbol).length, 12) * 18.5 + 18, y, `${r.share.toFixed(1)}%`, { size: 22, fill: '#78716c' });
    s += t(right, y, fmtMoney(r.valueCcy, ccy), { size: 30, anchor: 'end' });
    const bw = isNum(r.share) ? Math.max(4, (r.share / 100) * (right - left)) : 0;
    s += `<rect x="${left}" y="${y + 16}" width="${right - left}" height="8" fill="#e7e5e4"/><rect x="${left}" y="${y + 16}" width="${bw.toFixed(1)}" height="8" fill="#7c3aed"/>`;
    y += 80;
  }
  y += 4;
  if (other.smallCount) { s += t(left, y, `+ ${other.smallCount} small token${other.smallCount === 1 ? '' : 's'}`, { size: 24, fill: '#57534e' }); s += t(right, y, fmtSmallSum(other.smallValue, ccy), { size: 24, anchor: 'end', fill: '#57534e' }); y += 36; }
  if (other.unpricedCount && y < 1040) { s += t(left, y, `+ ${other.unpricedCount} token${other.unpricedCount === 1 ? '' : 's'} without a price`, { size: 24, fill: '#57534e' }); s += t(right, y, 'not counted', { size: 24, anchor: 'end', fill: '#57534e' }); }
  s += dash(1056);
  s += t(left, 1100, `WHAT IF · LAST ${days} DAYS`, { size: 24, fill: '#57534e', ls: 3 });
  if (w.ok) {
    const cells = [['mix', 'THIS WALLET'], ['sol', '100% SOL'], ['spyx', '100% SPYx']];
    cells.forEach(([k, label], i) => {
      const cx = left + ((right - left) / 3) * i;
      s += t(cx, 1136, label, { size: 20, fill: '#78716c' });
      s += t(cx, 1178, w[k] ? fmtPct(w[k].pct) : 'n/a', { size: 38, bold: true, fill: !w[k] ? '#78716c' : w[k].pct >= 0 ? '#047857' : '#b91c1c' });
    });
  } else s += t(left, 1160, 'unavailable', { size: 30, fill: '#78716c' });
  s += t(Wd / 2, 1262, `No. ${receipt.receiptNo} · ${String(receipt.generatedAt).slice(0, 16).replace('T', ' ')} UTC`, { size: 22, anchor: 'middle', fill: '#ffffff' });
  s += t(Wd / 2, 1298, 'Data by CoinGecko API · solreceipt · not financial advice', { size: 22, anchor: 'middle', fill: '#ffffff', sans: true });
  return `${s}</svg>`;
}
