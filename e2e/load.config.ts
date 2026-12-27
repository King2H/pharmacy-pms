import { defineConfig } from '@playwright/test';
import journeys from './playwright.config.js';

/**
 * The counter load test (#175, CA-10), on demand: the first-installation journey sets up a fresh installation, then
 * the load test runs on it. Start the production stack from empty volumes first (docs/performance.md).
 */
export default defineConfig({
  ...journeys,
  testDir: '.',
  testMatch: ['journeys/01-first-installation.spec.ts', 'load/*.spec.ts'],
});
