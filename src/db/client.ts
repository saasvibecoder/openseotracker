import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema';

export type Database = DrizzleD1Database<typeof schema>;

/**
 * Creates a Drizzle client bound to a D1 binding.
 *
 * Callers always pass the binding explicitly (from `getEnv()` at the edge, or
 * a simulated binding in tests) — the DB layer never imports runtime globals,
 * so the same repositories serve HTTP handlers, queue consumers, and tests.
 */
export function createDb(d1: D1Database): Database {
  return drizzle(d1, { schema });
}
