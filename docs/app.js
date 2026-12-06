// SolReceipt page: renders one receipt JSON (all four currencies) entirely in the browser.
import { CURRENCIES, CCY, WINDOWS, fmtSmallSum, fmtMoney, fmtPrice, fmtAmount, fmtPct, shortAddr, checkAddress, receiptRows, whatIf, whatIfSentence, chartSvg, cardSvg, lineName, lineColor, esc, isNum } from './lib.js';

const $ = (id) => document.getElementById(id);
const state = { health: null, receipt: null, ccy: 'usd', days: 30, privacy: false, reqId: 0 };
// Data source: the local JSON API (default) or pre-built JSON files (static Live Demo on GitHub Pages).
// In static mode the browser makes no API call at all: it only reads files that sit next to this page.
const STATIC = document.querySelector('meta[name="solreceipt-data"]')?.content === 'static';
const DEMO_ONLY = 'This Live Demo shows recorded data for the example wallets only. Run SolReceipt on your computer with a CoinGecko API key to look up any wallet.';
async function getJson(kind, address) {
  if (!STATIC) {
    const res = await fetch(kind === 'health' ? 'api/health' : `api/receipt?address=${encodeURIComponent(address)}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }
  if (kind === 'receipt' && !(state.health?.examples || []).some((e) => e.address === address)) throw new Error(DEMO_ONLY);
  const res = await fetch(kind === 'health' ? 'demo-data/health.json' : `demo-data/receipt-${address}.json`);
  if (!res.ok) throw new Error(kind === 'health' ? `Demo data not found (${res.status})` : DEMO_ONLY);
  return res.json();
}

// ---------- routing ----------
function parseHash() {
  const m = /^#\/w\/([^?]+)(?:\?(.*))?$/.exec(location.hash || '');
  if (!m) return null;
  const q = new URLSearchParams(m[2] || '');
  return { address: decodeURIComponent(m[1]), ccy: q.get('c'), days: Number(q.get('d')) };
}
function setHash(address) { location.hash = `#/w/${encodeURIComponent(address)}?c=${state.ccy}&d=${state.days}`; }
function syncHash() { if (state.receipt) history.replaceState(null, '', `#/w/${encodeURIComponent(state.receipt.address)}?c=${state.ccy}&d=${state.days}`); }

async function route() {
  const h = parseHash();
  if (!h) { state.receipt = null; $('out').hidden = true; $('out').innerHTML = ''; $('hero').hidden = false; document.title = 'SolReceipt — your Solana wallet as a receipt'; return; }
  if (CURRENCIES.includes(h.ccy)) state.ccy = h.ccy;
  if (WINDOWS.includes(h.days)) state.days = h.days;
  if (state.receipt && state.receipt.address === h.address) return render();
  await load(h.address);
}

// ---------- data ----------
async function load(address) {
  const chk = checkAddress(address);
  $('hero').hidden = false;
  if (!chk.ok) { showMsg(chk.message); $('out').hidden = true; return; }
  showMsg('');
  $('addr').value = chk.address;
  const my = ++state.reqId;
  $('out').hidden = false;
  $('out').innerHTML = '<div class="loading" role="status"><div class="spinner"></div>Printing your receipt…<br><span class="tiny">Reading balances from Solana and prices from CoinGecko.</span></div>';
  try {
    const body = await getJson('receipt', chk.address);
    if (my !== state.reqId) return;
    state.receipt = body;
    render();
  } catch (e) {
    if (my !== state.reqId) return;
    state.receipt = null;
    $('out').innerHTML = `<div class="errbox" role="alert"><b>We could not print this receipt.</b><br>${esc(e.message)}</div>`;
  }
}

function showMsg(text) {
  const el = $('addr-msg');
  el.textContent = text; el.hidden = !text;
  $('addr').setAttribute('aria-invalid', text ? 'true' : 'false');
}
function submit() {
  const chk = checkAddress($('addr').value);
  if (!chk.ok) return showMsg(chk.message);
  showMsg('');
  if (parseHash()?.address === chk.address) load(chk.address); else setHash(chk.address);
}

// ---------- render ----------
const when = (iso) => `${String(iso).slice(0, 16).replace('T', ' ')} UTC`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const seg = (id, items, current, label) => `<div class="seg" id="${id}" role="group" aria-label="${esc(label)}">${items.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${String(v) === String(current)}">${esc(t)}</button>`).join('')}</div>`;

function receiptHtml(r) {
  const c = state.ccy;
  const { rows, other, total } = receiptRows(r, c);
  const wallet = state.privacy ? 'hidden (privacy mode)' : `<a href="${esc(r.links.solscan)}" target="_blank" rel="noopener" title="${esc(r.address)}">${esc(shortAddr(r.address, 6))} ↗</a>`;
  let h = `<article class="paper" id="receipt" aria-label="Wallet receipt"><h2>SOLRECEIPT</h2><p class="sub">Solana wallet receipt</p>`;
  h += `<div class="kv"><span>No.</span><span class="v" id="rno">${esc(r.receiptNo)}</span></div>`;
  h += `<div class="kv"><span>Date</span><span class="v">${esc(when(r.generatedAt))}</span></div>`;
  h += `<div class="kv"><span>Wallet</span><span class="v" id="rwallet">${wallet}</span></div>`;
  h += `<div class="kv"><span>Currency</span><span class="v">${esc(CCY[c].code)} · ${esc(CCY[c].name)}</span></div><hr class="rule">`;
  if (!rows.length) h += `<p class="thanks">No priced holdings found in this wallet.</p>`;
  for (const x of rows) {
    const sym = x.kind === 'native' ? esc(x.symbol) : `<a href="${esc(x.solscan)}" target="_blank" rel="noopener">${esc(x.symbol)}</a>`;
    h += `<div class="item" data-sym="${esc(x.symbol)}"><div class="l1"><span class="sym">${sym}${x.source === 'dex' ? '<span class="tag" title="Price from on-chain trading pools">pool price</span>' : ''}</span><span class="val">${esc(fmtMoney(x.valueCcy, c))}</span></div>`;
    h += `<div class="l2"><span>${esc(fmtAmount(x.amount))} × ${esc(fmtPrice(x.priceCcy, c))}</span><span>${x.share === null ? '' : `${x.share.toFixed(1)}%`}</span></div></div>`;
  }
  h += '<hr class="rule">';
  if (other.smallCount) h += `<div class="sumline" id="sum-small"><span>+ ${plural(other.smallCount, 'small token')}</span><span>${esc(fmtSmallSum(other.smallValue, c))}</span></div>`;
  if (other.unpricedCount) h += `<div class="sumline" id="sum-unpriced"><span>+ ${plural(other.unpricedCount, 'token')} without a price</span><span>not counted</span></div>`;
  if (r.counts.nfts) h += `<div class="sumline" id="sum-nft"><span>+ ${plural(r.counts.nfts, 'collectible')} (NFTs)</span><span>not valued</span></div>`;
  if (other.smallCount || other.unpricedCount || r.counts.nfts) h += '<hr class="rule">';
  h += `<div class="total"><span>TOTAL</span><span class="amt" id="total">${esc(fmtMoney(total, c))}</span></div><hr class="rule dbl">`;
  if (rows.some((x) => x.source === 'dex')) h += `<p class="note"><b>pool price</b> = this token is not on CoinGecko's exchange list, so its price comes from on-chain trading pools tracked by CoinGecko. Only used when those pools hold at least $10,000.</p>`;
  if (other.unpricedCount) {
    const list = (r.unpriced || []).slice(0, 40).map((u) => `<li><a href="${esc(u.solscan)}" target="_blank" rel="noopener">${esc(u.symbol)}</a>: ${esc(fmtAmount(u.amount))} · ${esc(u.reason)}</li>`).join('');
    h += `<details class="more"><summary>Why are ${plural(other.unpricedCount, 'token')} not counted?</summary><p class="note">SolReceipt never guesses a price. A token is left out of the total when CoinGecko has no price for it, or when its market is too small to trust.</p><ul>${list}</ul>${(r.unpriced || []).length > 40 ? `<p class="note">…and ${(r.unpriced.length - 40)} more.</p>` : ''}</details>`;
  }
  h += `<div class="barcode" aria-hidden="true"></div><p class="thanks">${esc(plural(r.counts.tokenAccounts, 'token account'))} read · ${r.mode === 'live' ? 'live data' : 'snapshot data'}<br><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Powered by CoinGecko API</a></p></article>`;
  return h;
}

function whatIfHtml(r) {
  const c = state.ccy, w = whatIf(r, state.days, c);
  let h = `<section class="card" id="whatif"><h3>What if?</h3><p class="hint">Would this wallet have done better holding just one thing?</p>${seg('days', WINDOWS.map((d) => [d, `${d} days`]), state.days, 'Period')}`;
  if (!w.ok) return `${h}<p class="sentence" id="wi-sentence">Unavailable: ${esc(w.reason)}</p></section>`;
  h += '<div class="tiles">';
  for (const k of ['mix', 'sol', 'spyx']) {
    const x = w[k];
    h += `<div class="tile${w.best === k ? ' best' : ''}" data-k="${k}"><div class="k"><span class="dot" style="background:${lineColor(k)}"></span>${esc(lineName(k))}</div>`;
    h += x ? `<div class="pct ${x.pct >= 0 ? 'up' : 'down'}">${esc(fmtPct(x.pct))}</div><div class="amt">${esc(fmtMoney(x.now, c, { compact: true }))}</div>` : '<div class="pct">n/a</div><div class="amt">unavailable</div>';
    h += '</div>';
  }
  h += `</div>${chartSvg(w, c)}<p class="sentence" id="wi-sentence">${esc(whatIfSentence(w, c))}</p>`;
  h += `<div class="method"><b>How to read this.</b> It takes what the wallet holds <b>right now</b> and prices it ${w.days} days ago (${esc(w.startDate)}) and today. It assumes the balances did not change in between: SolReceipt does not read transaction history, so this is <b>not</b> a profit/loss statement or a tax record. SPYx is a token that follows the S&amp;P 500 stock index; its price here is the token's market price.`;
  if (isNum(w.coveragePct) && w.coveragePct < 99.95) h += ` This comparison covers <b>${w.coveragePct.toFixed(1)}%</b> of the priced value.`;
  if (w.excluded.length) {
    h += `<br><b>Left out (${w.excluded.length}):</b><ul id="wi-excluded">${w.excluded.slice(0, 8).map((e) => `<li>${esc(e.symbol)}: ${esc(e.reason)}</li>`).join('')}</ul>`;
    if (w.excluded.length > 8) h += `…and ${w.excluded.length - 8} more small holdings.`;
  }
  return `${h}</div></section>`;
}

const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const currentCard = () => cardSvg(state.receipt, { ccy: state.ccy, privacy: state.privacy ? 'hidden' : 'short', days: state.days });
function shareHtml() {
  return `<section class="card" id="share"><h3>Share card</h3><p class="hint">A picture of this receipt, ready to post or keep.</p><div class="share"><img id="card-img" alt="Receipt card preview" width="1080" height="1350" src="${svgUrl(currentCard())}"><div>
  <label class="switch"><input type="checkbox" id="privacy"${state.privacy ? ' checked' : ''}><span>Privacy mode: hide the wallet address</span></label>
  <p class="hint" style="margin:8px 0 0">${state.privacy ? 'The address is hidden on the receipt and on the card.' : 'The card shows a shortened address (first and last 4 characters).'}</p>
  <div class="btns"><button type="button" class="btn" id="dl-png">Download PNG</button><button type="button" class="btn alt" id="dl-svg">Download SVG</button></div><p class="status" id="dl-status" role="status"></p></div></div></section>`;
}

function evidenceHtml(r) {
  const items = r.evidence.map((e) => {
    const link = e.source === 'CoinGecko API' ? `<code>${esc(e.endpoint.length > 90 ? `${e.endpoint.slice(0, 90)}…` : e.endpoint)}</code>` : `<code>${esc(e.endpoint)}</code> on ${esc(e.url.replace('https://', ''))}`;
    return `<li><span class="src">${esc(e.source)}</span> · ${esc(e.label)}<br>${link} · ${esc(when(e.fetchedAt))}</li>`;
  }).join('');
  const sol = state.privacy ? '' : `<li><span class="src">Solscan</span> · check this wallet yourself: <a href="${esc(r.links.solscan)}" target="_blank" rel="noopener">open wallet on Solscan ↗</a></li>`;
  const toks = r.holdings.filter((x) => x.kind === 'token').slice(0, 12).map((x) => `<a href="${esc(x.solscan)}" target="_blank" rel="noopener">${esc(x.symbol)} ↗</a>`).join(' · ');
  return `<section class="card" id="evidence"><details class="ev"><summary>Evidence: where every number comes from (${r.evidence.length} sources)</summary>
  <p class="hint" style="margin-top:8px">Prices, names and history: <b>CoinGecko API</b>. Balances: the <b>Solana network</b>, read-only. ${r.mode === 'live' ? `${esc(String(r.stats.coingeckoCalls))} CoinGecko calls and ${esc(String(r.stats.rpcCalls))} Solana calls, ${esc((r.stats.ms / 1000).toFixed(1))} s.` : 'Snapshot mode: these are recorded responses, replayed without any network call.'}</p>
  <ul class="evlist">${sol}${toks ? `<li><span class="src">Solscan</span> · tokens on this receipt: ${toks}</li>` : ''}${items}</ul></details><p class="hint" style="margin:10px 0 0"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener"><b>Powered by CoinGecko API</b></a></p></section>`;
}

function render() {
  const r = state.receipt;
  if (!r) return;
  $('hero').hidden = true;
  document.title = `SolReceipt · ${state.privacy ? 'wallet' : shortAddr(r.address)} · ${fmtMoney(r.totals[state.ccy], state.ccy)}`;
  const warn = r.warnings.length ? `<div class="warn" id="warnings">${r.warnings.map(esc).join('<br>')}</div>` : '';
  $('out').hidden = false;
  $('out').innerHTML = `<div class="toolbar">${seg('ccy', CURRENCIES.map((c) => [c, CCY[c].code]), state.ccy, 'Currency')}<button type="button" class="link" id="again">← Another wallet</button></div>${warn}
  <div class="grid"><div>${receiptHtml(r)}</div><div>${whatIfHtml(r)}${shareHtml()}${evidenceHtml(r)}</div></div>`;
  syncHash();
}

// ---------- downloads ----------
function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const fileBase = () => `solreceipt-${state.receipt.receiptNo.toLowerCase()}-${state.ccy}`;
function downloadSvg() {
  save(new Blob([currentCard()], { type: 'image/svg+xml' }), `${fileBase()}.svg`);
  $('dl-status').textContent = 'SVG saved.';
}
function downloadPng() {
  const status = $('dl-status');
  status.textContent = 'Making the picture…';
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350;
    cv.getContext('2d').drawImage(img, 0, 0, 1080, 1350);
    cv.toBlob((b) => { if (!b) { status.textContent = 'This browser could not make a PNG. Please use the SVG button.'; return; } save(b, `${fileBase()}.png`); status.textContent = 'PNG saved (1080 × 1350).'; }, 'image/png');
  };
  img.onerror = () => { status.textContent = 'This browser could not make a PNG. Please use the SVG button.'; };
  img.src = svgUrl(currentCard());
}

// ---------- events ----------
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.id === 'go') return submit();
  if (b.dataset.example) { $('addr').value = b.dataset.example; return submit(); }
  if (b.id === 'again') { location.hash = '#/'; $('addr').value = ''; setTimeout(() => $('addr').focus(), 50); return; }
  if (b.id === 'dl-svg') return downloadSvg();
  if (b.id === 'dl-png') return downloadPng();
  const group = b.closest('.seg');
  if (group?.id === 'ccy') { state.ccy = b.dataset.v; return render(); }
  if (group?.id === 'days') { state.days = Number(b.dataset.v); return render(); }
});
document.addEventListener('change', (ev) => { if (ev.target.id === 'privacy') { state.privacy = ev.target.checked; render(); } });
$('addr').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') submit(); });
$('addr').addEventListener('input', () => showMsg(''));
window.addEventListener('hashchange', route);

(async function init() {
  try {
    state.health = await getJson('health');
    const h = state.health;
    $('mode').hidden = false;
    $('mode').textContent = h.mode === 'live' ? 'LIVE DATA' : 'DEMO SNAPSHOT';
    if (h.mode !== 'live') { $('banner').hidden = false; $('banner').innerHTML = `<div><b>Snapshot data, captured ${esc(when(h.capturedAt))}.</b> ${STATIC ? 'This Live Demo replays recorded data for the example wallets, so nothing is fetched live and no API key is involved. Run SolReceipt with your own CoinGecko API key to look up any wallet.' : 'No API key is set, so only the example wallets work. Add a CoinGecko API key to look up any wallet with live data.'}</div>`; }
    $('examples').innerHTML = `<span>Or try:</span>${h.examples.map((e) => `<button type="button" class="chip" data-example="${esc(e.address)}">${esc(e.label)}</button>`).join('')}`;
  } catch { $('banner').hidden = false; $('banner').innerHTML = `<div>${STATIC ? 'The demo data could not be loaded.' : 'The SolReceipt server is not reachable.'}</div>`; }
  route();
})();
