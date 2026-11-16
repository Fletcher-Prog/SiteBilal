import { defineConfig } from '@playwright/test';
import { AUTH } from './e2e/helpers';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 1,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3001',
    headless: true,
  },
  webServer: {
    command: 'npm start',
    port: 3001,
    timeout: 15_000,
    reuseExistingServer: true,
    env: { SEED_DEMO: '1', JWT_SECRET: process.env.JWT_SECRET || 'vitritrack-secret' },
  },
  projects: [
    { name: 'api', testMatch: '*-api.spec.ts', use: { extraHTTPHeaders: AUTH } },
    { name: 'e2e', testMatch: '*.spec.ts', testIgnore: '*-api.spec.ts' },
  ],
});
