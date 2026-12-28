import { expect, test } from '../support/csp.js';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { installPharmacy, runInApi } from '../support/server.js';
import { addUser, choosePassword, openAllSections, setUpTwoStep, signIn } from '../support/ui.js';

/**
 * A new pharmacy, from an empty server to a second user at work: set up the installation, the administrator
 * signs in and creates a user with a role, and that user signs in and sees only the pages the role allows.
 */
test('first installation: administrator creates a user, who sees only permitted pages', async ({ page }) => {
  const status = await page.request.get('/api/v1/setup/status');
  expect(await status.json(), 'the E2E journeys need a fresh installation').toEqual({ configured: false });

  const admin = installPharmacy();

  // The administrator signs in with the one-time password. Their role needs two-step sign-in (#170): they add the
  // pharmacy to an authenticator app and keep the recovery codes. Then they must choose their own password. The
  // app is in Amharic (the default, and the administrator's own language); they switch to English, which is saved.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: am.auth.signInTitle })).toBeVisible();
  await signIn(page, admin.username, admin.oneTimePassword);
  await setUpTwoStep(page, am, admin.username);
  await expect(page.getByRole('heading', { name: am.auth.changePasswordTitle })).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await choosePassword(page, en, admin.oneTimePassword, 'administrator password 2026');
  await page.reload();
  await expect(page.getByRole('heading', { name: en.home.title })).toBeVisible();

  // The menu is grouped into collapsible sections; only those with a page the role allows are shown.
  const nav = page.getByRole('navigation', { name: en.nav.main });
  // The administrator also keeps the tax settings (#129), under Finance.
  await expect(nav.getByRole('button')).toHaveText([
    en.nav.sections.catalogue,
    en.nav.sections.finance,
    en.nav.sections.admin,
  ]);
  await openAllSections(nav);
  await expect(nav.getByRole('link')).toHaveText([
    en.nav.home,
    en.nav.products,
    en.nav.taxSettings,
    en.nav.users,
    en.nav.roles,
    en.nav.settings,
    en.nav.audit,
    en.nav.exceptions,
    // Backups are the administrator's (backups.manage), so is their status page (#155).
    en.nav.systemStatus,
  ]);

  // The menu folds to an icon rail and back; names stay as tooltips.
  await page.getByRole('button', { name: en.nav.collapseMenu }).click();
  await expect(nav.getByRole('link', { name: en.nav.home })).toHaveAttribute('title', en.nav.home);
  await page.getByRole('button', { name: en.nav.expandMenu }).click();

  // Their account page says two-step sign-in is on, with ten recovery codes, and cannot be turned off.
  await page.getByRole('link', { name: en.nav.account }).click();
  await expect(page.getByText(en.twoStep.statusOn_other.replace('{{count}}', '10'))).toBeVisible();
  await expect(page.getByText(en.twoStep.requiredForRoles)).toBeVisible();

  // A new auditor (read-only: audit log and reports), added on the Users page; the one-time password is shown once.
  const temporaryPassword = await addUser(page, en, {
    username: 'almaz',
    fullName: 'Almaz Tesfaye',
    role: 'Auditor (read-only)',
  });

  await nav.getByRole('link', { name: en.nav.users }).click();
  await expect(page.getByRole('row', { name: /almaz/ })).toContainText('Auditor (read-only)');

  await page.getByRole('button', { name: en.nav.logout }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The new user works in Amharic (the default for new users): the app follows their preference. An auditor's role
  // does not need two-step sign-in: the password is enough.
  await signIn(page, 'almaz', temporaryPassword);
  await choosePassword(page, am, temporaryPassword, 'auditor password 2026');
  await expect(page.getByRole('heading', { name: am.home.title })).toBeVisible();

  const userNav = page.getByRole('navigation', { name: am.nav.main });
  // An auditor reads shift and day reports, the sales report, purchase history, the purchases summary and the stock valuation (costs.view), returns, expiry reports, disposals,
  // payables, expenses, receivables and customer payments, customers, payment methods, the profit and loss, the tax summary and settings (reports.all), patients, prescribers and facilities (patients.view), and the registers
  // (reports.all), the audit log and the exceptions by user (audit.view), and changes nothing.
  await expect(userNav.getByRole('button')).toHaveText([
    am.nav.sections.sales,
    am.nav.sections.clinical,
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
    am.nav.dayClose,
    am.nav.salesReport,
    am.nav.prescriptions,
    am.nav.patients,
    am.nav.prescribers,
    am.nav.facilities,
    am.nav.prescriptionRegister,
    am.nav.controlledRegister,
    am.nav.products,
    am.nav.supplierReturns,
    am.nav.purchaseHistory,
    am.nav.purchaseSummary,
    am.nav.nearExpiry,
    am.nav.expiryCalendar,
    am.nav.disposals,
    am.nav.stockValuation,
    am.nav.stockMovements,
    am.nav.slowStock,
    am.nav.payables,
    am.nav.supplierPayments,
    am.nav.expenses,
    am.nav.receivables,
    am.nav.customerPayments,
    am.nav.customers,
    am.nav.paymentMethods,
    am.nav.profitAndLoss,
    am.nav.profitability,
    am.nav.taxSummary,
    am.nav.taxSettings,
    am.nav.audit,
    am.nav.exceptions,
  ]);

  // A page the role does not allow, typed in the address bar, stays closed.
  await page.goto('/users');
  await expect(page.getByRole('alert')).toHaveText(am.common.notAllowed);

  // The audit log, which the role allows, shows the whole story in the user's language.
  await page.goto('/audit');
  const log = page.getByRole('table');
  for (const action of [
    'installation.set_up',
    'user.created',
    'auth.two_step_set_up',
    'auth.password_changed',
  ] as const) {
    await expect(log.getByRole('cell', { name: am.audit.actions[action], exact: true }).first()).toBeVisible();
  }

  expect(runInApi(['node', 'api/dist/audit-verify.mjs'])).toMatch(/Audit chain intact/);
});
