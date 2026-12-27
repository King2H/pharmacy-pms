import { expect, type Locator, type Page } from '@playwright/test';
import type { en } from '../../apps/web/src/i18n/en.js';
import { addAccount, nextCode } from './totp.js';

/** Opens every collapsed menu section, so that all the links the role allows are visible. */
export async function openAllSections(nav: Locator) {
  const closed = nav.locator('button[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
}

export async function signIn(page: Page, username: string, password: string) {
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.keyboard.press('Enter');
}

export async function choosePassword(page: Page, texts: typeof en, current: string, next: string) {
  await expect(page.getByRole('heading', { name: texts.auth.changePasswordTitle })).toBeVisible();
  await page.getByLabel(texts.auth.currentPassword, { exact: true }).fill(current);
  await page.getByLabel(texts.auth.newPassword, { exact: true }).fill(next);
  await page.getByRole('button', { name: texts.auth.changePassword }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
}

/** An administrator adds a user on the Users page; returns the one-time password it shows once. */
export async function addUser(
  page: Page,
  texts: typeof en,
  user: { username: string; fullName: string; role: string },
): Promise<string> {
  await page.goto('/users');
  await page.getByRole('link', { name: texts.users.add }).click();
  await expect(page.getByRole('heading', { name: texts.users.addTitle })).toBeVisible();
  await page.getByLabel(texts.auth.username, { exact: true }).fill(user.username);
  await page.getByLabel(texts.admin.fullName, { exact: true }).fill(user.fullName);
  await page.getByRole('checkbox', { name: user.role }).check();
  await page.getByRole('button', { name: texts.users.add }).click();
  const password = page.getByLabel(texts.users.oneTimePassword);
  await expect(password).toBeVisible();
  return (await password.textContent())!.trim();
}

/**
 * The first sign-in of a user whose roles need two-step sign-in (#170): the key is added to the authenticator app,
 * its first code confirms it, and the recovery codes are kept. Returns the recovery codes.
 */
export async function setUpTwoStep(page: Page, texts: typeof en, username: string): Promise<string[]> {
  await expect(page.getByRole('heading', { name: texts.twoStep.setUpTitle })).toBeVisible();
  await expect(page.getByRole('img', { name: texts.twoStep.qrLabel })).toBeVisible();
  addAccount(username, (await page.getByLabel(texts.twoStep.secret, { exact: true }).textContent())!);
  await page.getByLabel(texts.twoStep.firstCode, { exact: true }).fill(await nextCode(username));
  await page.getByRole('button', { name: texts.twoStep.confirmApp }).click();
  const list = page.getByRole('list', { name: texts.twoStep.recoveryCodes });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  const codes = (await list.getByRole('listitem').allTextContents()).map((code) => code.trim());
  await page.getByRole('button', { name: texts.twoStep.codesKept }).click();
  return codes;
}

/** The second step of a sign-in: the code the app shows now. */
export async function enterTwoStepCode(page: Page, texts: typeof en, username: string) {
  await expect(page.getByRole('heading', { name: texts.twoStep.title })).toBeVisible();
  await page.getByLabel(texts.twoStep.code, { exact: true }).fill(await nextCode(username));
  await page.getByRole('button', { name: texts.twoStep.continue }).click();
}
