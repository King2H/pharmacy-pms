import { defineConfig, devices } from '@playwright/test';

/**
 * E2E journeys against the production images (deploy/compose.yml), through Caddy over HTTPS, exactly as a
 * counter PC sees the server. Start the stack first (docs/development.md); CI does the same.
 */
export default defineConfig({
  testDir: './journeys',
  // The journeys share one installation and run in order.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : [['list']],
  outputDir: '../test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'https://localhost',
    // Caddy's own certificate authority (`tls internal`), which counter PCs install and the test browser does not.
    ignoreHTTPSErrors: true,
    viewport: { width: 1366, height: 768 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH || undefined },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } } }],
});
