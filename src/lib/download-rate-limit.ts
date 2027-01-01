import { isIP } from "node:net";
import { performance } from "node:perf_hooks";

type Entry = { count: number; expiresAt: number };
type LimitResult = { allowed: true } | { allowed: false; retryAfter: number };

// Vercel overwrites its forwarded client-IP headers. On other hosts, do not
// trust caller-supplied IP headers: share one conservative anonymous bucket.
export function downloadClientKey(headers: Headers, isVercel: boolean): string {
  if (!isVercel) return "unknown";

  const value = (headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for"))?.trim();
  if (!value || value.length > 45 || value.includes("%")) return "unknown";

  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return "unknown";

  const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (!mapped) return normalized;
  const upper = Number.parseInt(mapped[1], 16);
  const lower = Number.parseInt(mapped[2], 16);
  return `${upper >> 8}.${upper & 255}.${lower >> 8}.${lower & 255}`;
}

export function createDownloadRateLimiter({
  windowMs = 60_000,
  maxRequestsPerClient = 20,
  maxRequestsPerInstance = 240,
  maxClients = 512,
  now = () => performance.now(),
} = {}) {
  const clients = new Map<string, Entry>();
  let total: Entry | undefined;

  const retry = (expiresAt: number, timestamp: number): LimitResult => ({
    allowed: false,
    retryAfter: Math.max(1, Math.ceil((expiresAt - timestamp) / 1000)),
  });

  return {
    get activeClients() { return clients.size; },

    check(key: string): LimitResult {
      const timestamp = now();

      // Fixed expirations follow insertion order; remove only the expired
      // prefix, including clients that never made another request.
      for (const [client, entry] of clients) {
        if (entry.expiresAt > timestamp) break;
        clients.delete(client);
      }

      if (!total || total.expiresAt <= timestamp) {
        total = { count: 0, expiresAt: timestamp + windowMs };
      }

      const existing = clients.get(key);
      if (existing && existing.count >= maxRequestsPerClient) {
        return retry(Math.max(existing.expiresAt, total.count >= maxRequestsPerInstance ? total.expiresAt : 0), timestamp);
      }
      if (total.count >= maxRequestsPerInstance) {
        return retry(total.expiresAt, timestamp);
      }
      if (!existing && clients.size >= maxClients) {
        // Do not evict live entries: rotating identities must not reset quotas.
        const oldest = clients.values().next().value!;
        return retry(oldest.expiresAt, timestamp);
      }

      if (existing) existing.count++;
      else clients.set(key, { count: 1, expiresAt: timestamp + windowMs });
      total.count++;
      return { allowed: true };
    },
  };
}
