import { defineConfig } from '@playwright/test';
import journeys from './playwright.config.js';

/**
 * Prepares the ZAP baseline scan (#175): a signed-in session on the installation the E2E journeys left. Its own
 * output folder, so the journeys' results (and the authenticator's keys) stay.
 */
export default defineConfig({
  ...journeys,
  testDir: './zap',
  outputDir: '../test-results/zap/run',
  // The journeys' HTML report stays as they left it.
  reporter: [['list']],
});
