import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { jobsWorkerConfig } from './workers/jobs/config';

export default defineConfig({
  output: 'server',
  site: 'https://openseotracker.seiverank.workers.dev',
  integrations: [react()],
  adapter: cloudflare({
    imageService: 'passthrough',
    auxiliaryWorkers: [{ config: jobsWorkerConfig, devOnly: true }],
  }),
  vite: {
    plugins: [tailwindcss()],
  },
});
