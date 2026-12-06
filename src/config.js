import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_BASE_URL = 'https://pro-api.coingecko.com/api/v3';
export const DEFAULT_RPC_URL = 'https://api.mainnet-beta.solana.com';
export const SNAPSHOT_PATH = path.join(ROOT, 'data', 'snapshot.json');

// Minimal .env reader (no dependency). Real environment variables always win.
export function loadDotEnv(file = path.join(ROOT, '.env'), env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return env; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (env[k] === undefined || env[k] === '') env[k] = v;
  }
  return env;
}

export function getConfig(env = process.env) {
  const apiKey = (env.COINGECKO_API_KEY || '').trim();
  const baseUrl = (env.COINGECKO_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const rpcUrl = (env.SOLANA_RPC_URL || DEFAULT_RPC_URL).trim();
  const port = Number(env.PORT) || 8788;
  const forceSnapshot = /^(1|true|yes)$/i.test(env.SOLRECEIPT_SNAPSHOT || '');
  return { apiKey, baseUrl, rpcUrl, port, mode: forceSnapshot || !apiKey ? 'snapshot' : 'live' };
}
