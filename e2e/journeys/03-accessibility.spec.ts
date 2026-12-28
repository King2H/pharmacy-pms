import AxeBuilder from '@axe-core/playwright';
import { writeFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from '../support/csp.js';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { enterTwoStepCode, signIn } from '../support/ui.js';

/**
 * Accessibility of the core screens (#173, CA-09): an axe-core scan against the WCAG 2.0, 2.1 and 2.2 A and AA
 * rules, in each language. A serious or critical finding fails the journey; every finding is attached to the
 * report. Follows the counter journey, whose owner (two-step sign-in set up) has a product and an open shift.
 */
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const BLOCKING = new Set(['serious', 'critical']);

for (const [language, texts, switchName] of [
  ['am', am, 'አማርኛ'],
  ['en', en, 'English'],
] as const) {
  test(`accessibility of the core screens in ${language}`, async ({ page }, testInfo) => {
    // Each sign-in needs a fresh code from the authenticator, which can take up to one 30-second step.
    test.setTimeout(180_000);
    const scan = async (screen: string) => {
      // WCAG 3.1.1: the page names its language, so a screen reader reads Amharic with an Amharic voice.
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await scanScreen(page, testInfo, `${language} ${screen}`);
    };

    await page.goto('/login');
    await page.getByRole('button', { name: switchName }).click();
    await expect(page.getByRole('heading', { name: texts.auth.signInTitle })).toBeVisible();
    await scan('sign-in');

    await signIn(page, 'selam', 'owner password 2026');
    // The app takes the owner's saved language at sign-in; this run's is chosen again.
    await expect(page.getByRole('heading', { name: either(en.twoStep.title, am.twoStep.title) })).toBeVisible();
    await expect(async () => {
      await page.getByRole('button', { name: switchName }).click();
      await expect(page.getByRole('heading', { name: texts.twoStep.title })).toBeVisible({ timeout: 1000 });
    }).toPass();
    await scan('two-step code');
    await enterTwoStepCode(page, texts, 'selam');
    await expect(page.getByRole('navigation', { name: texts.nav.main })).toBeVisible();
    // Saved as the owner's own language (the switch on the two-step page only changes this computer's).
    await page.getByRole('button', { name: switchName }).click();

    await screen(page, '/', texts.home.title);
    await scan('home');

    // The counter with a line on the sale.
    await page.goto('/counter');
    const find = page.getByLabel(texts.productPicker.label);
    await expect(find).toBeFocused();
    await find.fill('PAN-500');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('row', { name: /Panadol/ })).toBeVisible();
    await scan('counter');

    await screen(page, '/products', texts.nav.products);
    await scan('product list');
    await screen(page, '/products/new');
    await scan('product form');
    // WCAG 3.3.1: sent empty, the form puts the cursor on the first field in error, which reads out its message.
    await page.getByRole('button', { name: texts.products.add }).click();
    const invalid = page.locator(':focus');
    await expect(invalid).toHaveAttribute('aria-invalid', 'true');
    await expect(invalid).toHaveAccessibleDescription(/\S/);
    await screen(page, '/goods-receipts/new');
    await scan('goods receipt form');
    await screen(page, '/prescriptions/new');
    await scan('new prescription');
    await screen(page, '/dispensing-orders/new');
    await scan('new dispensing order');
    await screen(page, '/day-close', texts.dayClose.title);
    await scan('day close');

    await page.getByRole('button', { name: texts.nav.logout }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
}

const either = (...names: string[]) => new RegExp(`^(${names.join('|')})$`);

/** Opens a page and waits until it has drawn its heading (`name`, when given) and finished loading. */
async function screen(page: Page, path: string, name?: string) {
  await page.goto(path);
  const heading = page.getByRole('heading', { level: 1, ...(name ? { name } : {}) });
  await expect(heading.first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

async function scanScreen(page: Page, testInfo: TestInfo, name: string) {
  const results = await new AxeBuilder({ page }).withTags(RULES).analyze();
  const summary = (list: typeof results.violations) =>
    list.map((rule) => ({
      rule: rule.id,
      impact: rule.impact,
      help: rule.help,
      nodes: rule.nodes.map((node) => ({ target: node.target.join(' '), summary: node.failureSummary })),
    }));
  const findings = summary(results.violations);
  // What axe could not decide by itself (often colour contrast over an image or a gradient): checked by hand.
  const toReview = summary(results.incomplete);
  // Contrast that axe could not measure because something covered the text (the fixed header, or the page
  // bottom): measured again with the text scrolled into view.
  const contrast = results.incomplete.find((rule) => rule.id === 'color-contrast')?.nodes ?? [];
  const remeasured = [];
  for (const node of contrast) {
    const selector = node.target.join(' ');
    await page.locator(selector).first().scrollIntoViewIfNeeded();
    const again = await new AxeBuilder({ page }).include(selector).withRules(['color-contrast']).analyze();
    remeasured.push({
      target: selector,
      passed: again.passes.length > 0,
      failed: again.violations.length > 0,
      undecided: again.incomplete.map((rule) => rule.nodes.map((n) => n.failureSummary).join('; ')),
    });
  }
  const focus = await focusIndicators(page);
  const reflow = await reflowAt320(page);
  const file = testInfo.outputPath(`axe ${name}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      { passed: results.passes.length, findings, toReview, contrastRemeasured: remeasured, focus, reflow },
      null,
      2,
    ),
  );
  expect
    .soft(
      remeasured.filter((item) => item.failed),
      `text below the contrast minimum on ${name}`,
    )
    .toEqual([]);
  await testInfo.attach(`axe ${name}`, { path: file, contentType: 'application/json' });
  expect.soft(focus.unmarked, `controls with no visible focus on ${name}`).toEqual([]);
  expect.soft(reflow, `sideways scrolling at 320 pixels on ${name}`).toEqual({ overflow: 0, sticking: [] });
  expect(results.passes.length, `axe checked ${name}`).toBeGreaterThan(10);
  const blocking = findings.filter((finding) => BLOCKING.has(finding.impact ?? ''));
  expect.soft(blocking, `serious or critical accessibility findings on ${name}`).toEqual([]);
}

/**
 * WCAG 2.4.7 (focus visible): Tab through the first controls of the screen; each focused one must show an outline
 * or a ring. Returns the controls reached and those with no visible indicator.
 */
async function focusIndicators(page: Page, presses = 15) {
  await page.locator('body').focus();
  const reached: string[] = [];
  const unmarked: string[] = [];
  for (let i = 0; i < presses; i += 1) {
    await page.keyboard.press('Tab');
    const seen = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const outlined = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
      const ring = style.boxShadow !== 'none';
      const label = element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? '';
      return { what: `${element.tagName.toLowerCase()} "${label}"`, visible: outlined || ring };
    });
    if (!seen) continue;
    reached.push(seen.what);
    if (!seen.visible) unmarked.push(seen.what);
  }
  return { reached: reached.length, unmarked };
}

/**
 * WCAG 1.4.10 (reflow): at 320 CSS pixels wide (1280 pixels at 400% zoom) the page must not scroll sideways; a
 * data table may scroll in its own box. Returns how far the page scrolls sideways, and the visible elements that
 * stick out of the window outside a table.
 */
async function reflowAt320(page: Page) {
  const before = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(200);
  const measured = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    window.scrollTo(100_000, window.scrollY);
    const overflow = Math.round(window.scrollX);
    window.scrollTo(0, window.scrollY);
    const sticking = [...document.querySelectorAll<HTMLElement>('main *, header *, nav *')]
      .filter((element) => element.getBoundingClientRect().right > width + 1)
      .filter((element) => !element.closest('table'))
      .filter((element) => getComputedStyle(element).visibility !== 'hidden')
      .slice(0, 8)
      .map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`);
    return { overflow, sticking };
  });
  await page.setViewportSize(before);
  return measured;
}
