import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';
import { jobsWorkerConfig } from './workers/jobs/config';

export default defineConfig({
  output: 'server',
  site: 'https://openseotracker.example',
  adapter: cloudflare({
    imageService: 'passthrough',
    auxiliaryWorkers: [{ config: jobsWorkerConfig, devOnly: true }],
  }),
  vite: {
    plugins: [tailwindcss()],
  },
});
