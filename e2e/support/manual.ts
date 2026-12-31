import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

/**
 * Screenshots for the user manual (docs/user-manual.md). Taken only when MANUAL_SCREENSHOTS names a folder, so
 * that the journeys in CI stay as they are; `docs/development.md` says how to make them again.
 */
export async function manualShot(page: Page, name: string) {
  const folder = process.env.MANUAL_SCREENSHOTS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: join(folder, `${name}.png`) });
}
