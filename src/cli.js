// SolReceipt CLI: `solreceipt <address> [--currency usd|eur|idr|jpy] [--days 30|60|90] [--json]`, `solreceipt serve`.
import { getConfig, loadDotEnv } from './config.js';
import { makeClients, startServer } from './server.js';
import { buildReceipt } from './receipt.js';
import { EXAMPLES } from './examples.js';
import { CURRENCIES, WINDOWS, CCY, fmtSmallSum, fmtMoney, fmtPrice, fmtAmount, fmtPct, receiptRows, whatIf, lineName, checkAddress } from '../web/lib.js';

const HELP = `SolReceipt: a Solana wallet as a shop receipt. Read-only. Data by CoinGecko API.

Usage:
  solreceipt serve                         start the web app (http://127.0.0.1:8788)
  solreceipt <address> [options]           print the receipt in the terminal
  solreceipt examples                      list the example wallets

Options:
  --currency usd|eur|idr|jpy   display currency (default usd)
  --days 30|60|90              "what if" period (default 30)
  --json                       print the raw receipt JSON

Without COINGECKO_API_KEY the app runs in demo mode on a recorded snapshot (example wallets only).`;

const W = 46;
const line = (l, r = '') => { const gap = W - l.length - r.length; return gap >= 1 ? l + ' '.repeat(gap) + r : `${l}\n${' '.repeat(Math.max(0, W - r.length))}${r}`; };
const center = (s) => ' '.repeat(Math.max(0, Math.floor((W - s.length) / 2))) + s;

export function renderText(r, ccy = 'usd', days = 30) {
  const { rows, other, total } = receiptRows(r, ccy);
  const out = [center('S O L R E C E I P T'), center('Solana wallet receipt'), '', line('No.', r.receiptNo), line('Date', `${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC`), line('Wallet', `${r.address.slice(0, 6)}…${r.address.slice(-6)}`), line('Currency', CCY[ccy].code), '-'.repeat(W)];
  for (const h of rows) {
    out.push(line(`${h.symbol}${h.source === 'dex' ? ' *' : ''}`, fmtMoney(h.valueCcy, ccy)));
    out.push(line(`  ${fmtAmount(h.amount)} x ${fmtPrice(h.priceCcy, ccy)}`, h.share === null ? '' : `${h.share.toFixed(1)}%`));
  }
  out.push('-'.repeat(W));
  if (other.smallCount) out.push(line(`+ ${other.smallCount} small token${other.smallCount === 1 ? '' : 's'}`, fmtSmallSum(other.smallValue, ccy)));
  if (other.unpricedCount) out.push(line(`+ ${other.unpricedCount} token${other.unpricedCount === 1 ? '' : 's'} without a price`, 'not counted'));
  if (r.counts.nfts) out.push(line(`+ ${r.counts.nfts} collectible${r.counts.nfts === 1 ? '' : 's'} (NFTs)`, 'not valued'));
  out.push('='.repeat(W), line('TOTAL', fmtMoney(total, ccy)), '='.repeat(W));
  if (rows.some((h) => h.source === 'dex')) out.push('* price from on-chain trading pools (DEX)');
  const w = whatIf(r, days, ccy);
  out.push('', `WHAT IF, last ${days} days (today's balances, priced then and now)`);
  if (!w.ok) out.push(`  unavailable: ${w.reason}`);
  else {
    for (const k of ['mix', 'sol', 'spyx']) out.push(w[k] ? line(`  ${lineName(k)}`, `${fmtMoney(w[k].now, ccy)}  ${fmtPct(w[k].pct)}`) : line(`  ${lineName(k)}`, 'unavailable'));
    out.push(line('  Value at the start', fmtMoney(w.mix.then, ccy)));
    if (w.excluded.length) out.push(`  Left out (${w.excluded.length}): ${w.excluded.slice(0, 6).map((e) => e.symbol).join(', ')}${w.excluded.length > 6 ? ', …' : ''}`);
    out.push('  Assumes the wallet held the same balances for the whole period.', '  Not a transaction history, profit/loss or tax record.');
  }
  for (const x of r.warnings) out.push(`! ${x}`);
  out.push('', `${r.attribution} · not financial advice`, r.mode === 'live' ? 'Live data.' : `Snapshot data captured ${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC.`);
  return out.join('\n');
}

export async function main(argv = process.argv.slice(2), io = { out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`) }) {
  loadDotEnv();
  const cfg = getConfig();
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); flags[k] = k === 'json' || k === 'help' ? true : argv[++i]; } else pos.push(a); }
  const cmd = pos[0];
  if (!cmd || flags.help || cmd === 'help') { io.out(HELP); return 0; }
  if (cmd === 'examples') { for (const e of EXAMPLES) io.out(`${e.label}: ${e.address}`); return 0; }
  if (cmd === 'serve') {
    const { url } = await startServer(cfg);
    io.out(`SolReceipt running at ${url} (${cfg.mode === 'live' ? 'live data' : 'demo mode: recorded snapshot, no API key'}). Data by CoinGecko API.`);
    return null;
  }
  const ccy = String(flags.currency || 'usd').toLowerCase();
  const days = Number(flags.days || 30);
  if (!CURRENCIES.includes(ccy)) { io.err(`Unknown currency "${ccy}". Choose one of: ${CURRENCIES.join(', ')}.`); return 2; }
  if (!WINDOWS.includes(days)) { io.err(`Unknown period "${flags.days}". Choose one of: ${WINDOWS.join(', ')}.`); return 2; }
  const chk = checkAddress(cmd);
  if (!chk.ok) { io.err(chk.message); return 2; }
  const clients = makeClients(cfg);
  if (clients.snapshot && !clients.snapshot.wallets?.[chk.address]) { io.err('Demo mode has no API key, so only the example wallets can be shown (run `solreceipt examples`). Set COINGECKO_API_KEY to look up any wallet.'); return 3; }
  const receipt = await buildReceipt({ ...clients, address: chk.address });
  io.out(flags.json ? JSON.stringify(receipt, null, 1) : renderText(receipt, ccy, days));
  return 0;
}
