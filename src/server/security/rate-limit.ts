/**
 * KV-backed rate limiting (sliding window per key).
 *
 * Used for login/registration abuse protection and general per-principal API
 * limits. Best-effort: when the KV binding is unavailable the limiter fails
 * open rather than blocking legitimate traffic (documented in SECURITY.md).
 */

export interface RateLimiter {
  limit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; remaining: number }>;
}

interface WindowState {
  count: number;
  windowStart: number;
}

export class KvRateLimiter implements RateLimiter {
  constructor(
    private readonly kv: KVNamespace,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  async limit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; remaining: number }> {
    const storageKey = `ratelimit:${key}`;
    const now = this.now();
    let state: WindowState;
    try {
      const raw = await this.kv.get(storageKey);
      state = raw ? (JSON.parse(raw) as WindowState) : { count: 0, windowStart: now };
    } catch {
      return { allowed: true, remaining: maxRequests - 1 };
    }

    const active =
      state && now - state.windowStart < windowSeconds ? state : { count: 0, windowStart: now };
    active.count += 1;

    try {
      await this.kv.put(storageKey, JSON.stringify(active), { expirationTtl: windowSeconds + 60 });
    } catch {
      return { allowed: true, remaining: maxRequests - 1 };
    }

    return {
      allowed: active.count <= maxRequests,
      remaining: Math.max(0, maxRequests - active.count),
    };
  }
}
