import { defineConfig, devices } from '@playwright/test';

/**
 * E2e tests run against the real dev server (workerd + local D1/KV/queues).
 * `pnpm e2e` starts it automatically; an already-running server is reused.
 * Run `pnpm db:migrate:local` once before the first run so the schema exists.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4321',
    trace: 'retain-on-failure',
    extraHTTPHeaders: { 'x-e2e-bypass': '1' },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:4321',
    reuseExistingServer: !process.env.CI,
    timeout: 90_000,
  },
});
