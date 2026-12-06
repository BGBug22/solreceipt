// Read-only Solana JSON-RPC client. Three calls per wallet: getBalance and
// getTokenAccountsByOwner for the Token program and the Token-2022 program. No signing, no wallet connection.
import { RateLimitError } from './coingecko.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export class RpcError extends Error {
  constructor(method, status, detail) { super(`Solana RPC ${status ? `HTTP ${status}` : 'error'} on ${method}${detail ? `: ${detail}` : ''}`); this.name = 'RpcError'; this.status = status; }
}

/** Reduce a getTokenAccountsByOwner result to what SolReceipt reads. */
export function slimAccounts(value) {
  const out = { accounts: (value || []).length, items: [] };
  for (const a of value || []) {
    const info = a?.account?.data?.parsed?.info;
    const ta = info?.tokenAmount;
    if (!info?.mint || !ta || !/^\d+$/.test(String(ta.amount))) continue;
    if (ta.amount === '0') continue;
    out.items.push({ mint: info.mint, amount: ta.amount, decimals: ta.decimals });
  }
  return out;
}

export function createLiveRpc({ rpcUrl, fetchImpl = globalThis.fetch, timeoutMs = 40_000, now = () => Date.now() }) {
  const log = [];
  let halted = false, id = 0;
  async function call(method, params) {
    if (halted) throw new RateLimitError('Solana RPC', method);
    let res;
    try {
      res = await fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new RpcError(method, 0, e.name === 'TimeoutError' ? 'timed out' : 'network error'); }
    if (res.status === 429) { halted = true; throw new RateLimitError('Solana RPC', method); }
    if (!res.ok) throw new RpcError(method, res.status);
    const body = await res.json();
    if (body.error) {
      if (body.error.code === 429) { halted = true; throw new RateLimitError('Solana RPC', method); }
      throw new RpcError(method, 200, String(body.error.message || '').slice(0, 140));
    }
    log.push({ method, fetchedAt: new Date(now()).toISOString() });
    return body.result;
  }
  return {
    mode: 'live', host: new URL(rpcUrl).host,
    async getBalance(address) { const r = await call('getBalance', [address]); return { lamports: r.value, fetchedAt: new Date(now()).toISOString() }; },
    async getTokenAccounts(address, programId) { const r = await call('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }]); return { ...slimAccounts(r.value), fetchedAt: new Date(now()).toISOString() }; },
    calls: () => log.slice(), isHalted: () => halted,
  };
}

export function createSnapshotRpc(snap) {
  const need = (address) => { const w = snap.wallets?.[address]; if (!w) throw new RpcError('snapshot', 404, 'this wallet is not in the recorded snapshot'); return w; };
  return {
    mode: 'snapshot', host: snap.rpcHost,
    async getBalance(address) { return need(address).balance; },
    async getTokenAccounts(address, programId) { return need(address).tokens[programId]; },
    calls: () => [], isHalted: () => false,
  };
}
