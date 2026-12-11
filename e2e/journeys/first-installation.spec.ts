import { expect, test, type Locator, type Page } from '@playwright/test';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { installPharmacy, runInApi } from '../support/server.js';

/**
 * A new pharmacy, from an empty server to a second user at work: set up the installation, the administrator
 * signs in and creates a user with a role, and that user signs in and sees only the pages the role allows.
 */
test('first installation: administrator creates a user, who sees only permitted pages', async ({ page }) => {
  const status = await page.request.get('/api/v1/setup/status');
  expect(await status.json(), 'the E2E journeys need a fresh installation').toEqual({ configured: false });

  const admin = installPharmacy();

  // The administrator signs in with the one-time password and must choose their own. The app is in Amharic
  // (the default, and the administrator's own language); they switch to English, which is saved for them.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: am.auth.signInTitle })).toBeVisible();
  await signIn(page, admin.username, admin.oneTimePassword);
  await expect(page.getByRole('heading', { name: am.auth.changePasswordTitle })).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await choosePassword(page, en, admin.oneTimePassword, 'administrator password 2026');
  await page.reload();
  await expect(page.getByRole('heading', { name: en.home.title })).toBeVisible();

  // The menu is grouped into collapsible sections; only those with a page the role allows are shown.
  const nav = page.getByRole('navigation', { name: en.nav.main });
  await expect(nav.getByRole('button')).toHaveText([en.nav.sections.catalogue, en.nav.sections.admin]);
  await openAllSections(nav);
  await expect(nav.getByRole('link')).toHaveText([
    en.nav.home,
    en.nav.products,
    en.nav.users,
    en.nav.roles,
    en.nav.settings,
    en.nav.audit,
  ]);

  // The menu folds to an icon rail and back; names stay as tooltips.
  await page.getByRole('button', { name: en.nav.collapseMenu }).click();
  await expect(nav.getByRole('link', { name: en.nav.home })).toHaveAttribute('title', en.nav.home);
  await page.getByRole('button', { name: en.nav.expandMenu }).click();

  // A new auditor (read-only: audit log and reports), created as the administrator's session would.
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  const roles: { id: string; code: string }[] = await (await page.request.get('/api/v1/roles')).json();
  const auditor = roles.find((role) => role.code === 'auditor');
  expect(auditor).toBeDefined();
  const created = await page.request.post('/api/v1/users', {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: {
      username: 'almaz',
      fullName: 'Almaz Tesfaye',
      roleIds: [auditor!.id],
      branchIds: [session.branch.id],
    },
  });
  expect(created.status()).toBe(201);
  const { temporaryPassword } = await created.json();

  await nav.getByRole('link', { name: en.nav.users }).click();
  await expect(page.getByRole('row', { name: /almaz/ })).toContainText('Auditor (read-only)');

  await page.getByRole('button', { name: en.nav.logout }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The new user works in Amharic (the default for new users): the app follows their preference.
  await signIn(page, 'almaz', temporaryPassword);
  await choosePassword(page, am, temporaryPassword, 'auditor password 2026');
  await expect(page.getByRole('heading', { name: am.home.title })).toBeVisible();

  const userNav = page.getByRole('navigation', { name: am.nav.main });
  // An auditor reads shift reports, purchase history and the stock valuation (costs.view), returns, expiry reports, disposals and
  // payables, customers and payment methods (reports.all), and changes nothing.
  await expect(userNav.getByRole('button')).toHaveText([
    am.nav.sections.sales,
    am.nav.sections.catalogue,
    am.nav.sections.purchasing,
    am.nav.sections.inventory,
    am.nav.sections.finance,
    am.nav.sections.admin,
  ]);
  await openAllSections(userNav);
  await expect(userNav.getByRole('link')).toHaveText([
    am.nav.home,
    am.nav.shifts,
    am.nav.products,
    am.nav.supplierReturns,
    am.nav.purchaseHistory,
    am.nav.nearExpiry,
    am.nav.expiryCalendar,
    am.nav.disposals,
    am.nav.stockValuation,
    am.nav.payables,
    am.nav.supplierPayments,
    am.nav.customers,
    am.nav.paymentMethods,
    am.nav.audit,
  ]);

  // A page the role does not allow, typed in the address bar, stays closed.
  await page.goto('/users');
  await expect(page.getByRole('alert')).toHaveText(am.common.notAllowed);

  // The audit log, which the role allows, shows the whole story in the user's language.
  await page.goto('/audit');
  const log = page.getByRole('table');
  for (const action of ['installation.set_up', 'user.created', 'auth.password_changed'] as const) {
    await expect(log.getByRole('cell', { name: am.audit.actions[action], exact: true }).first()).toBeVisible();
  }

  expect(runInApi(['node', 'api/dist/audit-verify.mjs'])).toMatch(/Audit chain intact/);
});

/** Opens every collapsed menu section, so that all the links the role allows are visible. */
async function openAllSections(nav: Locator) {
  const closed = nav.locator('button[aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
}

async function signIn(page: Page, username: string, password: string) {
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.keyboard.press('Enter');
}

async function choosePassword(page: Page, texts: typeof en, current: string, next: string) {
  await expect(page.getByRole('heading', { name: texts.auth.changePasswordTitle })).toBeVisible();
  await page.getByLabel(texts.auth.currentPassword, { exact: true }).fill(current);
  await page.getByLabel(texts.auth.newPassword, { exact: true }).fill(next);
  await page.getByRole('button', { name: texts.auth.changePassword }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
}
