import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', timeout: 90000, workers: 1,
  expect: { timeout: 20000 },
  use: { baseURL: process.env.TECHUM_URL ?? 'http://127.0.0.1:5291', channel: 'chrome', screenshot: 'only-on-failure' },
});
