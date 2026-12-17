import { bindings, defineConfig } from 'cf/config';

/**
 * Cloudflare Worker configuration for the OpenSeoTracker application.
 *
 * Bindings declared here are available at runtime via `import { env } from 'cloudflare:workers'`
 * and typed via `src/lib/env.ts`. Secrets (SESSION_SECRET, ENCRYPTION_KEY) are NOT declared here:
 * they are set with the `cf` CLI (`cf deploy --secrets-file`) or locally in `.dev.vars`.
 */
export default defineConfig(({ mode }) => ({
  worker: {
    name: 'openseotracker',
    compatibilityDate: '2026-09-23',
    env: {
      DB: bindings.d1({ name: 'openseotracker-db' }),
      CACHE: bindings.kv(),
      STORAGE: bindings.r2({ name: 'openseotracker-storage' }),
      JOBS_QUEUE: bindings.queue({ name: 'openseotracker-jobs' }),
      APP_ENV: bindings.text(mode === 'production' ? 'production' : 'development'),
      APP_URL: bindings.text('https://openseotracker.example'),
      LOG_LEVEL: bindings.text('info'),
      SESSION_SECRET: bindings.secret(),
      ENCRYPTION_KEY: bindings.secret(),
    },
  },
}));
