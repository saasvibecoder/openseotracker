import { bindings, defineWorker, triggers } from 'cf/config';

/**
 * Configuration for the dedicated jobs worker.
 *
 * In development this runs as an auxiliary worker next to the Astro app
 * (see astro.config.ts). In production it is deployed separately with
 * `cf deploy`; see docs/DEPLOYMENT.md.
 *
 * It shares the same D1/KV/R2 resources as the application worker, consumes
 * the jobs queue, and can also produce to it (stale-job requeueing).
 */
export const jobsWorkerConfig = defineWorker({
  name: 'openseotracker-jobs',
  compatibilityDate: '2026-09-23',
  entrypoint: './workers/jobs/main.ts',
  env: {
    DB: bindings.d1({
      name: 'openseotracker-db',
      // Same stable ID as the app worker uses in development, so both workers
      // read the same local database. In production, set this to the real
      // provisioned D1 database ID (docs/DEPLOYMENT.md).
      id: '4f1c2a3b9d8e47f0a6c15b2e9d0f7a83',
    }),
    CACHE: bindings.kv(),
    STORAGE: bindings.r2({ name: 'openseotracker-storage' }),
    JOBS_QUEUE: bindings.queue({ name: 'openseotracker-jobs' }),
    APP_ENV: bindings.text('production'),
    APP_URL: bindings.text('https://openseotracker.example'),
    LOG_LEVEL: bindings.text('info'),
    SESSION_SECRET: bindings.secret(),
    ENCRYPTION_KEY: bindings.secret(),
  },
  triggers: [
    triggers.queue({
      name: 'openseotracker-jobs',
      maxBatchSize: 10,
      maxRetries: 3,
      deadLetterQueue: 'openseotracker-jobs-dlq',
    }),
    triggers.scheduled({ schedule: '*/15 * * * *' }),
  ],
});

export default jobsWorkerConfig;
