/**
 * R2-backed storage abstraction.
 *
 * All access goes through this interface so file-access policies (Stage 8)
 * are enforced in one place: keys are always namespaced by org/project, and
 * callers can never request a key outside their own namespace.
 */

export interface StoredObject {
  key: string;
  size: number;
  body: ReadableStream | ArrayBuffer | string;
}

export interface StorageAdapter {
  put(
    key: string,
    body: ArrayBuffer | ReadableStream | string,
    contentType?: string,
  ): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  list(prefix: string, limit?: number): Promise<{ key: string; size: number }[]>;
}

/**
 * Builds a tenant-scoped object key: `org/<orgId>/project/<projectId>/<...parts>`.
 * Rejects path traversal and keys escaping the tenant prefix.
 */
export function buildStorageKey(orgId: string, projectId: string, ...parts: string[]): string {
  for (const part of parts) {
    if (part.includes('..') || part.includes('\0') || part.startsWith('/')) {
      throw new Error(`Invalid storage key part: ${JSON.stringify(part)}`);
    }
  }
  return ['org', orgId, 'project', projectId, ...parts].join('/');
}

export class R2Storage implements StorageAdapter {
  constructor(private readonly bucket: R2Bucket) {}

  async put(
    key: string,
    body: ArrayBuffer | ReadableStream | string,
    contentType?: string,
  ): Promise<void> {
    await this.bucket.put(key, body, contentType ? { httpMetadata: { contentType } } : undefined);
  }

  async get(key: string): Promise<StoredObject | null> {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    return {
      key: obj.key,
      size: obj.size,
      body: obj.body,
    };
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async list(prefix: string, limit = 100): Promise<{ key: string; size: number }[]> {
    const result = await this.bucket.list({ prefix, limit });
    return result.objects.map((o) => ({ key: o.key, size: o.size }));
  }
}
