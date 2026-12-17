import type { DatabaseSync } from 'node:sqlite';

/**
 * Minimal D1Database implementation over node:sqlite, enough for drizzle-orm/d1.
 * Lets integration tests run the real repositories and services (the same code
 * paths as production) with an in-memory database and no Cloudflare account.
 *
 * Typed loosely here and cast once at the boundary: this adapter only needs to
 * satisfy the calls drizzle-orm/d1 actually makes.
 */

class SqlitePreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly bindings: unknown[] = [],
  ) {}

  bind(...values: unknown[]): SqlitePreparedStatement {
    return new SqlitePreparedStatement(this.db, this.sql, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...(this.bindings as never[])) as
      Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = { ...row } as Record<string, unknown>;
    if (colName === undefined) return plain as T;
    return (plain[colName] ?? null) as T;
  }

  async run(): Promise<{ success: true; meta: Record<string, unknown> }> {
    const info = this.db.prepare(this.sql).run(...(this.bindings as never[]));
    return {
      success: true,
      meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
    };
  }

  async all<T = unknown>(): Promise<{
    results: T[];
    success: true;
    meta: Record<string, unknown>;
  }> {
    const rows = this.db.prepare(this.sql).all(...(this.bindings as never[])) as Record<
      string,
      unknown
    >[];
    return { results: rows.map((r) => ({ ...r })) as T[], success: true, meta: {} };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const rows = this.db.prepare(this.sql).all(...(this.bindings as never[])) as Record<
      string,
      unknown
    >[];
    if (options?.columnNames) {
      const names = rows.length > 0 ? Object.keys(rows[0] as Record<string, unknown>) : [];
      return [names, ...rows.map((r) => Object.values(r))] as T[];
    }
    return rows.map((r) => Object.values(r)) as T[];
  }
}

export function createD1Adapter(db: DatabaseSync): D1Database {
  const adapter = {
    prepare: (sql: string) => new SqlitePreparedStatement(db, sql),
    async batch<T = unknown>(statements: SqlitePreparedStatement[]): Promise<{ results: T[] }[]> {
      const results: { results: T[] }[] = [];
      for (const stmt of statements) {
        results.push({ results: (await stmt.all<T>()).results });
      }
      return results;
    },
    async exec(sql: string): Promise<{ count: number }> {
      db.exec(sql);
      return { count: 0 };
    },
  };
  return adapter as unknown as D1Database;
}

/** Applies generated Drizzle migrations from src/db/migrations. */
export async function applyMigrations(db: DatabaseSync): Promise<void> {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = join(__dirname, '..', '..', 'src', 'db', 'migrations');
  const files = readdirSync(dir)
    .filter((f: string) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    db.exec(readFileSync(join(dir, file), 'utf8'));
  }
}
