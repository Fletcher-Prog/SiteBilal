import { defineConfig } from '@playwright/test';
import { AUTH } from './e2e/helpers';

// PORT et DB_PATH permettent de lancer plusieurs suites en parallèle sur des serveurs/bases isolés.
const PORT = Number(process.env.PORT || 3001);

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 1,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    command: 'npm start',
    port: PORT,
    timeout: 15_000,
    reuseExistingServer: true,
    env: { PORT: String(PORT), DB_PATH: process.env.DB_PATH || '', SEED_DEMO: '1', JWT_SECRET: process.env.JWT_SECRET || 'vitritrack-secret' },
  },
  projects: [
    { name: 'api', testMatch: '*-api.spec.ts', use: { extraHTTPHeaders: AUTH } },
    { name: 'e2e', testMatch: '*.spec.ts', testIgnore: '*-api.spec.ts' },
  ],
});
