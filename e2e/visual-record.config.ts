import { defineConfig } from '@playwright/test';
import journeys from './playwright.config.js';

/**
 * Records the screenshot comparison's data (#195, docs/web-styling.md): the journeys fill a fresh installation,
 * then every page is visited in both languages. Start the production stack from empty volumes first, as for the
 * journeys. `npm run visual:record`
 */
export default defineConfig({
  ...journeys,
  testDir: '.',
  testMatch: ['journeys/*.spec.ts', 'visual/record.spec.ts'],
});
