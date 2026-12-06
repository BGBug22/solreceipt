// CoinGecko API client. The key comes from the environment and only ever travels in the
// request header: it is never logged, cached, written to disk or put in an error message.
export class RateLimitError extends Error {
  constructor(who, what) { super(`${who} rate limit (HTTP 429) on ${what}. SolReceipt stops calling instead of retrying.`); this.name = 'RateLimitError'; this.status = 429; this.who = who; }
}
export class ApiError extends Error {
  constructor(path, status, detail) { super(`CoinGecko HTTP ${status} on ${path}${detail ? `: ${detail}` : ''}`); this.name = 'ApiError'; this.status = status; }
}

export function cacheKey(path, params = {}) {
  const q = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return q ? `${path}?${q}` : path;
}
/** Public, key-free URL of an API call (shown in Evidence blocks). */
export function publicUrl(baseUrl, path, params = {}) {
  const q = Object.keys(params).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k])).replace(/%2C/g, ',')}`).join('&');
  return `${baseUrl}${path}${q ? `?${q}` : ''}`;
}

export function createLiveClient({ apiKey, baseUrl, fetchImpl = globalThis.fetch, ttlMs = 60_000, concurrency = 4, timeoutMs = 25_000, now = () => Date.now() }) {
  if (!apiKey) throw new Error('COINGECKO_API_KEY is not set');
  const headerName = /pro-api\.coingecko\.com/.test(baseUrl) ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
  const cache = new Map();
  const log = [];
  let halted = false, active = 0;
  const queue = [];
  const acquire = () => new Promise((res) => { const go = () => { active++; res(); }; active < concurrency ? go() : queue.push(go); });
  const release = () => { active--; const n = queue.shift(); if (n) n(); };

  function get(path, params = {}, { ttl = ttlMs } = {}) {
    const key = cacheKey(path, params);
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttl) return hit.value;
    if (halted) return Promise.reject(new RateLimitError('CoinGecko', path));
    const p = (async () => {
      await acquire();
      try {
        if (halted) throw new RateLimitError('CoinGecko', path);
        const res = await fetchImpl(publicUrl(baseUrl, path, params), {
          headers: { accept: 'application/json', [headerName]: apiKey },
          signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
        });
        if (res.status === 429) { halted = true; throw new RateLimitError('CoinGecko', path); }
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.text()).slice(0, 160).replace(/\s+/g, ' '); } catch {}
          throw new ApiError(path, res.status, detail);
        }
        const data = await res.json();
        const fetchedAt = new Date(now()).toISOString();
        log.push({ key, fetchedAt });
        return { data, fetchedAt, path, params };
      } finally { release(); }
    })();
    cache.set(key, { at: now(), value: p });
    p.catch(() => cache.delete(key));
    return p;
  }
  return { mode: 'live', baseUrl, get, now, calls: () => log.slice(), isHalted: () => halted };
}

/** Replays recorded responses: same interface, zero network, zero key. Used by tests and keyless demo mode. */
export function createSnapshotClient(snap) {
  const t = Date.parse(snap.capturedAt);
  async function get(path, params = {}) {
    const hit = snap.coingecko[cacheKey(path, params)];
    if (!hit) throw new ApiError(path, 404, 'not in snapshot');
    if (hit.error) throw new ApiError(path, hit.error.status, hit.error.detail);
    return { data: hit.data, fetchedAt: hit.fetchedAt || snap.capturedAt, path, params };
  }
  return { mode: 'snapshot', baseUrl: snap.baseUrl, capturedAt: snap.capturedAt, get, now: () => t, calls: () => [], isHalted: () => false };
}
