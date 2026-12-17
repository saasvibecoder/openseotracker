import { env } from 'cloudflare:workers';
import { parseEnv, type RuntimeEnv } from './env';

let cached: RuntimeEnv | undefined;

/**
 * Edge-only accessor for the validated runtime environment.
 *
 * Do not import this from application/domain services or tests: those receive
 * `env` as an explicit dependency so they stay runtime-agnostic and testable.
 * Only Astro pages, API routes, and worker entrypoints may call this.
 */
export function getEnv(): RuntimeEnv {
  cached ??= parseEnv(env);
  return cached;
}
