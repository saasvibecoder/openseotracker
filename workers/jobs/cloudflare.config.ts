import { bindings, defineConfig } from 'cf/config';
import { jobsWorkerConfig } from './config.ts';

/**
 * Standalone deploy configuration for the jobs worker (`cf deploy` run from
 * this directory). The app's `cloudflare.config.ts` at the repo root is a
 * separate project: `cf` evaluates exactly one worker per project, so the
 * jobs worker needs its own config next to its vite build.
 *
 * The entrypoint and D1 database id are relative to this directory, unlike
 * `workers/jobs/config.ts` which is written for the repo root (Astro dev
 * auxiliary worker). In production the D1 id is omitted so `cf deploy`
 * binds the provisioned `openseotracker-db` by name.
 */
export default defineConfig(({ mode }) => ({
  worker: {
    ...jobsWorkerConfig,
    entrypoint: './main.ts',
    env: {
      ...jobsWorkerConfig.env,
      DB: bindings.d1({
        name: 'openseotracker-db',
        ...(mode === 'development' ? { id: '4f1c2a3b9d8e47f0a6c15b2e9d0f7a83' } : {}),
      }),
    },
  },
}));
