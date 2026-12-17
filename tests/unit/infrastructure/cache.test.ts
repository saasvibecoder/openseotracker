import { describe, expect, it, vi } from 'vitest';
import { KvCache, MIN_TTL_SECONDS, cacheTtlJitter } from '@/server/infrastructure/cache';

function fakeKv() {
  const store = new Map<string, string>();
  const puts: { key: string; value: string; options?: KVNamespacePutOptions | undefined }[] = [];
  const kv = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string, options?: KVNamespacePutOptions) => {
      puts.push({ key, value, options });
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
  return { kv, store, puts } as const;
}

describe('KvCache', () => {
  it('round-trips JSON values', async () => {
    const { kv } = fakeKv();
    const cache = new KvCache(kv as unknown as KVNamespace);

    await cache.set('k', { a: 1 }, 120);
    await expect(cache.get<{ a: number }>('k')).resolves.toEqual({ a: 1 });
  });

  it('returns null for missing keys', async () => {
    const { kv } = fakeKv();
    const cache = new KvCache(kv as unknown as KVNamespace);

    await expect(cache.get('missing')).resolves.toBeNull();
  });

  it('adds TTL jitter and clamps to the configured bounds', async () => {
    const { kv, puts } = fakeKv();
    const cache = new KvCache(kv as unknown as KVNamespace);

    await cache.set('k', 1, 120);
    expect(puts[0]?.options?.expirationTtl).toBeGreaterThanOrEqual(120);
    expect(puts[0]?.options?.expirationTtl).toBeLessThanOrEqual(120 + 59);

    await cache.set('short', 1, 1);
    expect(puts[1]?.options?.expirationTtl).toBeGreaterThanOrEqual(MIN_TTL_SECONDS);
  });

  it('cacheTtlJitter is injectable for deterministic tests', () => {
    expect(cacheTtlJitter(120, () => 0.5)).toBe(30);
  });

  it('deletes keys', async () => {
    const { kv, store } = fakeKv();
    const cache = new KvCache(kv as unknown as KVNamespace);

    await cache.set('k', 1, 120);
    await cache.delete('k');
    expect(store.has('k')).toBe(false);
  });
});
