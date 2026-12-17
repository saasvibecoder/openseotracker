import { bindings, defineWorker, triggers } from 'cf/config';

/**
 * Configuration for the dedicated jobs worker.
 *
 * In development this runs as an auxiliary worker next to the Astro app
 * (see astro.config.ts). In production it is deployed separately with
 * `cf deploy` from this directory; see docs/DEPLOYMENT.md.
 *
 * It shares the same D1/KV/R2 resources as the application worker and
 * consumes the jobs queue.
 */
export const jobsWorkerConfig = defineWorker({
  name: 'openseotracker-jobs',
  compatibilityDate: '2026-09-23',
  entrypoint: './workers/jobs/main.ts',
  env: {
    DB: bindings.d1({ name: 'openseotracker-db' }),
    CACHE: bindings.kv(),
    STORAGE: bindings.r2({ name: 'openseotracker-storage' }),
    APP_ENV: bindings.text('production'),
    LOG_LEVEL: bindings.text('info'),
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
