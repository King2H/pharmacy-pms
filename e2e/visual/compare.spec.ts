import { expect, test, type Page } from '@playwright/test';
import { fixedTime, harFile, languages, readRecording, shotName, sizes, type Language } from './shared.js';

/**
 * Screenshots of every recorded page of one web build, in each language, at each size and on paper, replaying the
 * recorded API answers (visual.config.ts). The first run keeps them as the baseline; later runs compare with it.
 */
const recording = readRecording();
/** Requests the recording has no answer for: the page would show an error, so the test fails. */
let unrecorded: string[] = [];
test.beforeEach(() => {
  unrecorded = [];
});
test.afterEach(() => {
  expect(unrecorded, 'API requests missing from the recording: run npm run visual:record again').toEqual([]);
});

async function open(page: Page, language: Language, signedIn: boolean) {
  // Anything not recorded fails the request, so a page can't quietly show live data.
  await page.context().routeFromHAR(harFile(language, signedIn), { url: '**/api/v1/**', notFound: 'abort' });
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/v1/')) unrecorded.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await page.addInitScript((lang) => localStorage.setItem('pms.language', lang), language);
  await page.clock.setFixedTime(fixedTime);
}

async function shoot(page: Page, path: string, language: Language) {
  const shot = { fullPage: true, animations: 'disabled', caret: 'hide' } as const;
  for (const [size, viewport] of Object.entries(sizes)) {
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize(viewport);
    await page.goto(path);
    await page
      .getByRole('heading', { level: 1 })
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    await page.waitForLoadState('networkidle');
    await expect.soft(page).toHaveScreenshot([language, size, `${shotName(path)}.png`], shot);
  }
  await page.setViewportSize(sizes.desktop);
  await page.emulateMedia({ media: 'print' });
  await expect.soft(page).toHaveScreenshot([language, 'print', `${shotName(path)}.png`], shot);
}

for (const language of languages) {
  for (const path of recording.pages)
    test(`${language} ${path}`, async ({ page }) => {
      await open(page, language, true);
      await shoot(page, path, language);
    });
  for (const path of recording.signedOut)
    test(`${language} ${path} (signed out)`, async ({ page }) => {
      await open(page, language, false);
      await shoot(page, path, language);
    });
}
