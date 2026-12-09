// The factory's own config. The target repository's Playwright settings are never used.
const { devices } = require('@playwright/test');

module.exports = {
  testDir: './tests',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  use: { baseURL: process.env.BASE_URL, ignoreHTTPSErrors: true, serviceWorkers: 'block' }, // the app under test may serve a self-signed certificate
  projects: [
    { name: 'ipad', use: { ...devices['iPad (gen 7) landscape'] } },
    { name: 'phone', use: { ...devices['iPhone 13 landscape'] } },
  ],
};
