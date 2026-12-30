import { defineConfig } from '@playwright/test';

const port = 3210;
// Google Chrome of the computer, so that no browser is downloaded. For another one, give its path in CHROME_PATH.
const executablePath = process.env.CHROME_PATH;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  // One application and one database for all: the files run after each other.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'en-GB',
    timezoneId: 'Europe/Helsinki',
    trace: 'retain-on-failure',
    ...(executablePath ? { launchOptions: { executablePath } } : { channel: 'chrome' }),
  },
  // The built application with an empty database that gets the sample data. See e2e/server.mjs.
  webServer: { command: 'node e2e/server.mjs', url: `http://127.0.0.1:${port}/api/health`, env: { PORT: String(port) }, gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 } },
});
