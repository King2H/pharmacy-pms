import { expect, type Locator, type Page } from '@playwright/test';
import type { en } from '../../apps/web/src/i18n/en.js';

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
