import { defineConfig } from '@playwright/test';

const origin = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000';
const { hostname, port } = new URL(origin);

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: {
    baseURL: origin,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  },
  webServer: {
    command: `npm start -- --hostname ${hostname} --port ${port || 3000}`,
    url: origin,
    reuseExistingServer: false,
    timeout: 45000,
  },
});
