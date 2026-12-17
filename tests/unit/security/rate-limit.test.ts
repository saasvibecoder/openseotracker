import { describe, expect, it, vi } from 'vitest';
import { KvRateLimiter } from '@/server/security/rate-limit';

function fakeKv() {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
    store,
  } as unknown as KVNamespace & { store: Map<string, string> };
}

describe('KvRateLimiter', () => {
  it('allows requests within the budget and blocks beyond it', async () => {
    const kv = fakeKv();
    const now = 1_000;
    const limiter = new KvRateLimiter(kv, () => now);

    for (let i = 0; i < 3; i++) {
      const result = await limiter.limit('login:1.2.3.4', 3, 60);
      expect(result.allowed).toBe(true);
    }
    const blocked = await limiter.limit('login:1.2.3.4', 3, 60);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it('resets the window once it has elapsed', async () => {
    const kv = fakeKv();
    let now = 1_000;
    const limiter = new KvRateLimiter(kv, () => now);

    for (let i = 0; i < 2; i++) await limiter.limit('login:1.2.3.4', 2, 60);
    expect((await limiter.limit('login:1.2.3.4', 2, 60)).allowed).toBe(false);

    now = 1_000 + 61;
    const after = await limiter.limit('login:1.2.3.4', 2, 60);
    expect(after.allowed).toBe(true);
  });

  it('keys are isolated per bucket and client', async () => {
    const kv = fakeKv();
    const limiter = new KvRateLimiter(kv, () => 1_000);

    await limiter.limit('login:a', 1, 60);
    expect((await limiter.limit('login:a', 1, 60)).allowed).toBe(false);
    expect((await limiter.limit('login:b', 1, 60)).allowed).toBe(true);
    expect((await limiter.limit('register:a', 1, 60)).allowed).toBe(true);
  });

  it('fails open when the KV binding is unavailable', async () => {
    const brokenKv = {
      get: vi.fn(async () => {
        throw new Error('kv down');
      }),
      put: vi.fn(async () => {
        throw new Error('kv down');
      }),
    } as unknown as KVNamespace;
    const limiter = new KvRateLimiter(brokenKv, () => 1_000);

    const result = await limiter.limit('login:1.2.3.4', 1, 60);
    expect(result.allowed).toBe(true);
  });
});
