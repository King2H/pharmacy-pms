import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { en } from '../../apps/web/src/i18n/en.js';
import { enterTwoStepCode, openAllSections, signIn } from '../support/ui.js';
import { fixedTime, harFile, languages, moveToPreview, recordingDir, type Language, type Recording } from './shared.js';

/**
 * Records the API's answers for every page, in both languages, after the journeys have filled the installation
 * (visual-record.config.ts). The comparison then replays them, so it needs no server or database.
 */
test.setTimeout(30 * 60_000);
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const everyUuid = new RegExp(uuid.source, 'g');
const languageNames: Record<Language, string> = { am: 'አማርኛ', en: 'English' };

async function recordingContext(context: BrowserContext, language: Language, signedIn: boolean) {
  await context.routeFromHAR(harFile(language, signedIn), {
    url: '**/api/v1/**',
    update: true,
    updateContent: 'embed',
  });
  await context.addInitScript((lang) => localStorage.setItem('pms.language', lang), language);
  const page = await context.newPage();
  await page.clock.setFixedTime(fixedTime);
  return page;
}

async function visit(page: Page, path: string) {
  await page.goto(path);
  await page
    .getByRole('heading', { level: 1 })
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  await page.waitForLoadState('networkidle');
}

test('record every page for the screenshot comparison', async ({ browser }) => {
  mkdirSync(recordingDir, { recursive: true });
  // Sign in once, as the owner the journeys created, who may open every page.
  const owner = await browser.newContext();
  const signInPage = await owner.newPage();
  await signInPage.goto('/login');
  await signInPage.getByRole('button', { name: 'English' }).click();
  await signIn(signInPage, 'selam', 'owner password 2026');
  await enterTwoStepCode(signInPage, en, 'selam');
  const nav = signInPage.getByRole('navigation', { name: en.nav.main });
  await expect(nav).toBeVisible();
  await openAllSections(nav);
  const menu = [
    ...new Set(await nav.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')!))),
  ];

  // One page of each kind linked from the menu pages, and from those in turn: a shift, its sales' receipts, a
  // product, a patient…
  const details = new Map<string, string>();
  let toVisit = menu;
  for (let depth = 0; depth < 2; depth++) {
    const found: string[] = [];
    for (const path of toVisit) {
      await visit(signInPage, path);
      const links = await signInPage
        .getByRole('main')
        .getByRole('link')
        .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));
      for (const link of links)
        if (link.startsWith('/') && !menu.includes(link) && uuid.test(link)) {
          const kind = link.replace(everyUuid, ':id').replace(/\?.*$/, '');
          if (!details.has(kind)) {
            details.set(kind, link);
            found.push(link);
          }
        }
    }
    toVisit = found;
  }
  const recording: Recording = { pages: [...menu, ...details.values()], signedOut: ['/login'] };

  for (const language of languages) {
    // Signed in, the app shows the user's own language: save it first, so the recorded session carries it.
    await visit(signInPage, '/');
    const saved = signInPage.waitForResponse(
      (response) => response.request().method() !== 'GET' && response.url().includes('/api/v1/'),
    );
    await signInPage.getByRole('button', { name: languageNames[language], exact: true }).click();
    await saved;
    const context = await browser.newContext({ storageState: await owner.storageState() });
    const page = await recordingContext(context, language, true);
    for (const path of recording.pages) await visit(page, path);
    await context.close();
    const signedOut = await browser.newContext();
    const login = await recordingContext(signedOut, language, false);
    for (const path of recording.signedOut) await visit(login, path);
    await signedOut.close();
  }
  await owner.close();
  for (const language of languages) for (const signedIn of [true, false]) moveToPreview(harFile(language, signedIn));
  writeFileSync(join(recordingDir, 'pages.json'), JSON.stringify(recording, null, 2));
  console.log(`Recorded ${recording.pages.length + recording.signedOut.length} pages in ${languages.join(' and ')}.`);
});
