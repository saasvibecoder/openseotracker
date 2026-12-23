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
      DB: bindings.d1({
        name: 'openseotracker-db',
        // Stable ID for the local simulator so `cf d1 migrations apply --local`
        // writes to the same database the dev server reads. In production the
        // database is provisioned by `cf deploy` (ID assigned by Cloudflare).
        ...(mode === 'development' ? { id: '4f1c2a3b9d8e47f0a6c15b2e9d0f7a83' } : {}),
      }),
      CACHE: bindings.kv(),
      STORAGE: bindings.r2({ name: 'openseotracker-storage' }),
      JOBS_QUEUE: bindings.queue({ name: 'openseotracker-jobs' }),
      APP_ENV: bindings.text(mode === 'production' ? 'production' : 'development'),
      APP_URL: bindings.text('https://openseotracker.seiverank.workers.dev'),
      LOG_LEVEL: bindings.text('info'),
      SESSION_SECRET: bindings.secret(),
      ENCRYPTION_KEY: bindings.secret(),
      DATAFORSEO_LOGIN: bindings.secret(),
      DATAFORSEO_PASSWORD: bindings.secret(),
      STRIPE_SECRET_KEY: bindings.secret(),
      STRIPE_WEBHOOK_SECRET: bindings.secret(),
      PLAN_PRICE_IDS: bindings.text('{}'),
    },
  },
}));
