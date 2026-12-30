import { defineConfig, devices } from '@playwright/test';
import { AUTH_STATE_PATH, hasE2EUser } from './tests/e2e/auth-env';

// Authenticated specs live under tests/e2e/authenticated and only run in the
// *-auth projects, which depend on the setup project for a saved session.
const AUTHENTICATED_SPECS = /authenticated\/.*\.spec\.ts$/;
const guestProject = { testIgnore: AUTHENTICATED_SPECS };
const authProject = {
  testMatch: AUTHENTICATED_SPECS,
  dependencies: ['setup'],
};
// storageState is only wired when credentials exist; otherwise the setup and
// the authenticated specs skip and no missing-file error is raised.
const authState = hasE2EUser ? { storageState: AUTH_STATE_PATH } : {};

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html', { outputFolder: 'playwright-report' }],
    ['json', { outputFile: 'test-results/playwright-results.json' }],
    process.env.CI ? ['github'] : ['list'],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      ...guestProject,
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      ...guestProject,
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      ...guestProject,
    },
    {
      // Scoped to the viewport-sensitive guest specs to keep CI runtime bounded;
      // the desktop projects already cover the rest of the guest suite.
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
      testMatch: [/mobile-layout\.spec\.ts$/, /auth-flow\.spec\.ts$/],
    },
    {
      name: 'chromium-auth',
      use: { ...devices['Desktop Chrome'], ...authState },
      ...authProject,
    },
    {
      name: 'mobile-chrome-auth',
      use: { ...devices['Pixel 5'], ...authState },
      ...authProject,
    },
  ],
  webServer: {
    command: process.env.CI ? 'bun run start' : 'bun run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
});
