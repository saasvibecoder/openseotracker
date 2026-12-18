import { describe, expect, it, vi } from 'vitest';
import { R2Storage, buildStorageKey } from '@/server/infrastructure/storage';

function fakeR2() {
  const objects = new Map<string, { body: ArrayBuffer; size: number; key: string }>();
  return {
    objects,
    bucket: {
      put: vi.fn(async (key: string, body: ArrayBuffer) => {
        objects.set(key, { body, size: body.byteLength, key });
      }),
      get: vi.fn(async (key: string) => objects.get(key) ?? null),
      delete: vi.fn(async (key: string) => {
        objects.delete(key);
      }),
      list: vi.fn(async ({ prefix, limit }: { prefix: string; limit?: number }) => {
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit);
        return { objects: keys.map((key) => ({ key, size: objects.get(key)!.size })) };
      }),
    },
  } as const;
}

describe('buildStorageKey', () => {
  it('namespaces keys by org and project', () => {
    expect(buildStorageKey('o1', 'p1', 'reports', 'a.pdf')).toBe('org/o1/project/p1/reports/a.pdf');
  });

  it('rejects path traversal and absolute parts', () => {
    expect(() => buildStorageKey('o1', 'p1', '../escape')).toThrow();
    expect(() => buildStorageKey('o1', 'p1', '/abs')).toThrow();
  });
});

describe('R2Storage', () => {
  it('puts, gets, lists and deletes within the tenant prefix', async () => {
    const { bucket } = fakeR2();
    const storage = new R2Storage(bucket as unknown as R2Bucket);

    const body = new TextEncoder().encode('hello').buffer;
    await storage.put('org/o1/project/p1/file.txt', body, 'text/plain');

    const obj = await storage.get('org/o1/project/p1/file.txt');
    expect(obj?.key).toBe('org/o1/project/p1/file.txt');

    const listed = await storage.list('org/o1/project/p1/');
    expect(listed).toHaveLength(1);

    await storage.delete('org/o1/project/p1/file.txt');
    await expect(storage.get('org/o1/project/p1/file.txt')).resolves.toBeNull();
  });
});
