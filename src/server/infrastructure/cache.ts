/**
 * KV-backed cache abstraction with TTL conventions.
 *
 * Conventions (see docs/DEVELOPMENT.md):
 * - Every key is namespaced by org (and optionally project) so tenant data can
 *   never collide across organizations: `buildCacheKey(orgId, ...parts)`.
 * - TTLs are always explicit; there is no "forever" cache entry.
 * - A small random jitter (0-59s) is added to every TTL so mass expiries do
 *   not stampede the database.
 * - Values are JSON-serialized. Non-JSON values are not supported on purpose.
 */

export const MIN_TTL_SECONDS = 60;
export const MAX_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface Cache {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export class KvCache implements Cache {
  constructor(private readonly kv: KVNamespace) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.kv.get(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      await this.kv.delete(key);
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const clamped = Math.min(Math.max(ttlSeconds, MIN_TTL_SECONDS), MAX_TTL_SECONDS);
    const ttl = clamped + cacheTtlJitter(clamped);
    await this.kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
  }

  async delete(key: string): Promise<void> {
    await this.kv.delete(key);
  }
}

/** Deterministic-in-tests jitter: 0-59s, injected from the outside. */
export function cacheTtlJitter(_ttlSeconds: number, random: () => number = Math.random): number {
  return Math.floor(random() * 60);
}

export function buildCacheKey(orgId: string, ...parts: (string | number)[]): string {
  return ['org', orgId, ...parts.map((p) => String(p))].join(':');
}
