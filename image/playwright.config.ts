// The factory's own config. The target repository's Playwright settings are never used.
const { devices } = require('@playwright/test');

module.exports = {
  testDir: './tests',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  use: { baseURL: process.env.BASE_URL, ignoreHTTPSErrors: true, serviceWorkers: 'block' }, // the app under test may serve a self-signed certificate
  // The screen sizes a project may ask for in its "viewports" setting.
  projects: [
    { name: 'ipad', use: { ...devices['iPad (gen 7) landscape'] } },
    { name: 'phone', use: { ...devices['iPhone 13 landscape'] } },
    { name: 'phone-portrait', use: { ...devices['iPhone 13'] } },
    { name: 'ipad-portrait', use: { ...devices['iPad (gen 7)'] } },
    { name: 'api' }, // no browser: tests use only the request fixture
    { name: 'desktop', use: { ...devices['Desktop Safari'] } },
  ],
};
