import { defineConfig, devices } from '@playwright/test';
import { previewOrigin } from './visual/shared.js';

/**
 * The screenshot comparison of the web app (#195, docs/web-styling.md), on any computer: it serves one build with
 * `vite preview` and replays the recorded API answers, so it needs no server or database. Run it on main with
 * --update-snapshots to keep the baseline, then on the branch to compare. `npm run visual`
 */
export default defineConfig({
  testDir: './visual',
  testMatch: 'compare.spec.ts',
  snapshotPathTemplate: '{testDir}/.baseline/{arg}{ext}',
  outputDir: '../test-results/visual',
  fullyParallel: true,
  timeout: 120_000,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report/visual' }]],
  // A colour may differ by about one level between runs (anti-aliasing); a change of a few levels already fails.
  expect: { toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.01 } },
  use: {
    baseURL: previewOrigin,
    trace: 'off',
    launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH || undefined },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run preview --workspace=apps/web -- --port 4173 --strictPort',
    cwd: '..',
    url: previewOrigin,
    reuseExistingServer: false,
  },
});
