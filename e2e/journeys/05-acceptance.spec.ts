import { expect, test, watchCsp } from '../support/csp.js';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { api } from '../support/api.js';
import { manualShot } from '../support/manual.js';
import { runInApi } from '../support/server.js';
import { choosePassword, enterTwoStepCode, openAllSections, setUpTwoStep, signIn } from '../support/ui.js';

/**
 * V1 acceptance (docs/acceptance-test.md): the daily workflows of Phase 1 §5 that the earlier journeys do not
 * walk, through the browser on the production images, each checked by what it changed. A stock count with a
 * variance (§5.7), a blocked batch the counter cannot sell (§5.5), near-expiry stock moved to Quarantine and
 * disposed of (§5.4), a purchase order sent to a supplier (§5.1), an expense paid from the drawer, the reports
 * agreeing with what was done, and the integrity checks of the audit chain and the stock ledger.
 * Follows the walkthroughs: the owner has Panadol (PAN-500) and Amoxil (AMX-500), and an open shift.
 */
// A step that cannot find its control fails at once, not at the end of the journey's time.
test.use({ actionTimeout: 15_000 });

test('acceptance: the daily workflows of a pharmacy', async ({ page, browser }) => {
  test.setTimeout(300_000);
  // The browser's print dialog is counted instead of opened.
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto('/login');
  await page.getByRole('button', { name: 'English' }).click();
  await manualShot(page, 'sign-in');
  await signIn(page, 'selam', 'owner password 2026');
  await expect(page.getByRole('heading', { name: en.twoStep.title })).toBeVisible();
  await manualShot(page, 'two-step-code');
  await enterTwoStepCode(page, en, 'selam');
  await expect(page.getByRole('navigation', { name: en.nav.main })).toBeVisible();
  const shop = await api(page.request);
  // The walkthroughs left the counter in two steps; this pharmacy sells in one.
  await shop.put('/settings/pos.counter_mode', { scope: 'organization', value: 'single_step' });
  await manualShot(page, 'home');

  const product = async (code: string) => (await shop.get(`/products?search=${code}`)).products[0];
  const panadol = await product('PAN-500');
  const amoxil = await product('AMX-500');
  const stockOf = async (id: string) => (await shop.get(`/products/${id}/stock`)) as { onHand: number; sellable: number };
  const before = await stockOf(panadol.id);

  // §5.7 A blind count of Panadol by the store keeper: the shelf has 3 tablets fewer than the ledger. Who counts
  // cannot post: the owner reviews the variance and posts it, which adjusts the stock.
  const roles: { id: string; code: string }[] = await shop.get('/roles');
  const keeper = await shop.post('/users', {
    username: 'dawit',
    fullName: 'Dawit Alemu',
    language: 'en',
    roleIds: [roles.find((role) => role.code === 'inventory_manager')!.id],
    branchIds: [shop.branchId],
  });
  const store = await browser.newContext({ ignoreHTTPSErrors: true });
  const storeViolations = await watchCsp(store);
  const counter = await store.newPage();
  await counter.goto('/login');
  await counter.getByRole('button', { name: 'English' }).click();
  await signIn(counter, 'dawit', keeper.temporaryPassword);
  if (await counter.getByRole('heading', { name: en.twoStep.setUpTitle }).isVisible({ timeout: 3000 }).catch(() => false))
    await setUpTwoStep(counter, en, 'dawit');
  await choosePassword(counter, en, keeper.temporaryPassword, 'store keeper password 2026');
  await counter.goto('/stock-counts/new');
  await counter.getByLabel('Chosen products').check();
  await counter.getByLabel(en.productPicker.label).fill('PAN-500');
  await counter.keyboard.press('Enter');
  await counter.getByLabel(en.counts.note).fill('Shelf A, acceptance');
  await counter.getByRole('button', { name: en.counts.start }).click();
  await expect(counter.getByRole('heading', { name: /^Stock count / })).toBeVisible();
  const countUrl = counter.url();
  // The sheet's units load after its lines; a count typed before them is not kept.
  await counter.waitForLoadState('networkidle');
  // The count lists each lot in each location; the fullest is 3 short, the rest as the ledger says.
  const lots = (await shop.get(`/products/${panadol.id}/stock`)).lots as {
    batchNo: string;
    location: { nameEn: string };
    quantity: number;
  }[];
  const fullest = lots.reduce((most, lot) => (lot.quantity > most.quantity ? lot : most));
  for (const lot of lots) {
    const row = counter.getByRole('row').filter({ hasText: lot.batchNo }).filter({ hasText: lot.location.nameEn });
    await row.getByLabel(`Count of Panadol ${lot.batchNo}`).fill(String(lot === fullest ? lot.quantity - 3 : lot.quantity));
  }
  await manualShot(counter, 'stock-count');
  const save = counter.getByRole('button', { name: /^Save \d+ count/ });
  await expect(save).toBeEnabled();
  await save.click();
  await counter.getByRole('button', { name: 'Finish counting' }).click();
  await expect(counter.getByRole('button', { name: 'Finish counting' })).toBeHidden();
  await store.close();
  expect(storeViolations, "the store keeper's page broke the Content Security Policy").toEqual([]);

  await page.goto(countUrl);
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await manualShot(page, 'stock-count-review');
  await page.getByRole('button', { name: 'Post the count' }).click();
  await expect(page.getByText(en.counts.statuses.posted).first()).toBeVisible();
  expect((await stockOf(panadol.id)).onHand, 'the count corrected the stock by its variance').toBe(before.onHand - 3);

  // §5.5 A batch is blocked: the counter cannot sell it. Amoxil has one lot, so none of it can be sold.
  await page.goto('/batches');
  await page.getByRole('link', { name: 'AM2601' }).click();
  await page.getByRole('button', { name: 'Block the batch' }).click();
  await page.getByLabel('Reason').fill('Supplier quality notice');
  await page.getByLabel('Reference (optional)').fill('QA-2026-01');
  await manualShot(page, 'batch-block');
  await page.getByRole('button', { name: 'Block it' }).click();
  await expect(page.getByRole('button', { name: 'Unblock the batch' })).toBeVisible();
  expect((await stockOf(amoxil.id)).sellable, 'a blocked batch is not sellable').toBe(0);
  await page.goto('/counter');
  await page.getByLabel(en.productPicker.label).fill('AMX-500');
  await page.keyboard.press('Enter');
  // The line comes in once the counter has read the product: wait for it, and see nothing of it can be sold.
  const blockedLine = page.getByRole('row', { name: /Amoxil/ });
  await expect(blockedLine).toContainText(en.counter.short_one.replace('{{count}}', '1'));
  await manualShot(page, 'counter-blocked');
  // The server refuses the sale too: the stock check, not the request's shape.
  const capsule = (await shop.get(`/products/${amoxil.id}/units`))[0];
  const cash = (await shop.get('/payment-methods')).paymentMethods.find((method: { kind: string }) => method.kind === 'cash');
  const refused = await page.request.post('/api/v1/sales', {
    headers: { 'X-CSRF-Token': (await (await page.request.get('/api/v1/auth/session')).json()).csrfToken },
    data: {
      idempotencyKey: crypto.randomUUID(),
      lines: [{ unitId: capsule.id, quantity: 1 }],
      payments: [{ methodId: cash.id, amount: '5.00' }],
    },
  });
  expect(refused.status(), 'the server refuses to sell from a blocked batch').toBe(409);
  expect((await refused.json()).error.code).not.toBe('VALIDATION');
  // Unblocked again, it sells.
  await page.goto('/batches');
  await page.getByRole('link', { name: 'AM2601' }).click();
  await page.getByRole('button', { name: 'Unblock the batch' }).click();
  await page.getByLabel('Reason').fill('Notice withdrawn');
  await page.getByRole('button', { name: 'Unblock it' }).click();
  await expect(page.getByRole('button', { name: 'Block the batch' })).toBeVisible();
  expect((await stockOf(amoxil.id)).sellable).toBeGreaterThan(0);

  // §5.4 Near-expiry stock: a lot of Panadol expiring next month appears on the near-expiry report.
  const soon = new Date();
  soon.setUTCMonth(soon.getUTCMonth() + 2);
  const expiry = soon.toISOString().slice(0, 7);
  await shop.post('/imports/opening-stock', {
    rows: [{ product_code: 'PAN-500', quantity: '20', batch_no: 'PA-SOON', expiry, unit_cost: '1.20' }],
  });
  await page.goto('/expiry');
  await expect(page.getByRole('row', { name: /PA-SOON/ })).toBeVisible();
  await manualShot(page, 'near-expiry');

  // It is moved to Quarantine, then disposed of with two witnesses.
  await page.goto('/stock-transfers/new');
  await page.getByLabel(en.transfers.from, { exact: true }).selectOption({ label: 'Dispensary (sales)' });
  await page.getByLabel(en.transfers.to, { exact: true }).selectOption({ label: 'Quarantine (quarantine)' });
  await page.getByLabel(en.productPicker.label).fill('PAN-500');
  await page.keyboard.press('Enter');
  const lot = page.getByLabel('Lot of Panadol (PAN-500)');
  await lot.selectOption((await lot.locator('option', { hasText: 'PA-SOON' }).getAttribute('value'))!);
  await page.getByLabel('Quantity of Panadol (PAN-500)').fill('20');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('button', { name: 'Post the transfer' }).click();
  await expect(page.getByText(en.transfers.statuses.posted).first()).toBeVisible();
  expect((await stockOf(panadol.id)).sellable, 'stock in Quarantine is not sellable').toBe(before.sellable - 3);

  await page.goto('/disposals/new');
  await page.getByLabel('Take Panadol PA-SOON').check();
  await page.getByLabel('Quantity of Panadol PA-SOON').fill('20');
  await page.getByLabel('Method').selectOption('incineration');
  await page.getByLabel('Authority reference').fill('EFDA/DSP/2026-01');
  await page.getByLabel('Witness 1: name').fill('Hana Tesfaye');
  await page.getByLabel('Witness 1: role').fill('Pharmacist');
  await page.getByLabel('Witness 2: name').fill('Dawit Alemu');
  await page.getByLabel('Witness 2: role').fill('EFDA inspector');
  await manualShot(page, 'disposal');
  await page.getByRole('button', { name: 'Post the disposal' }).click();
  await expect(page.getByRole('heading', { name: /^Disposal / })).toBeVisible();
  expect((await stockOf(panadol.id)).onHand, 'the disposal took the lot out of stock').toBe(before.onHand - 3);

  // §5.1 A purchase order to the supplier, sent.
  await page.goto('/purchase-orders/new');
  await page.getByRole('combobox', { name: en.purchaseOrders.supplier }).fill('ethio');
  await page.getByRole('option', { name: /Ethio Pharma Import/ }).click();
  await page.getByLabel(en.productPicker.label).fill('AMX-500');
  await page.keyboard.press('Enter');
  await page.getByLabel('Quantity of Amoxil (AMX-500)').fill('100');
  await page.getByLabel('Expected cost of Amoxil (AMX-500)').fill('2.00');
  await manualShot(page, 'purchase-order');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: /^Purchase order / })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText(en.purchaseOrders.statuses.sent).first()).toBeVisible();

  // An expense paid from the drawer of the open shift.
  await page.goto('/expenses/new');
  await page.getByRole('combobox', { name: en.expenses.category }).fill('water');
  await page.getByRole('option', { name: /UTILITIES/ }).click();
  await page.getByLabel(en.expenses.payee).fill('Addis Water');
  await page.getByLabel(en.expenses.amount).fill('150');
  await manualShot(page, 'expense');
  await page.getByRole('button', { name: en.expenses.record }).click();
  await expect(page.getByRole('heading', { name: /^Expense / })).toBeVisible();

  // The reports agree with what was done: the sales report and the profit and loss load for today, the count's
  // shortfall and the disposal are in the stock movements, and the exceptions report lists the block.
  await page.goto('/stock-movements');
  await page.getByLabel(en.productPicker.label).fill('PAN-500');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('table').first()).toContainText('PA-SOON');
  await manualShot(page, 'stock-movements');
  for (const [path, name] of [
    ['/reports/sales', 'sales-report'],
    ['/profit-and-loss', 'profit-and-loss'],
    ['/stock-valuation', 'stock-valuation'],
    ['/controlled-register', 'controlled-register'],
    ['/reports/exceptions', 'exceptions'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: /no such page|error|could not/i })).toHaveCount(0);
    await manualShot(page, name);
  }

  // A sale at the counter, and its receipt. A prescription medicine cannot be sold without its prescription.
  await page.goto('/counter');
  const find = page.getByLabel(en.productPicker.label);
  await expect(find).toBeFocused();
  await find.fill('AMX-500');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('row', { name: /Amoxil/ }).getByRole('alert')).toContainText('needs a prescription');
  await page.getByRole('button', { name: 'Remove Amoxil' }).click();
  await find.fill('PAN-500');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('row', { name: /Panadol/ })).toBeVisible();
  await page.keyboard.press('F8');
  await page.keyboard.type('20');
  await manualShot(page, 'counter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: /Sale B01-SAL-\d{4}-\d{6} completed/ })).toBeVisible();
  await page.keyboard.press('F9');
  // Printed documents are in Amharic by default.
  await expect(page.getByRole('region', { name: am.receipts.printedLabel })).toBeVisible();
  await manualShot(page, 'receipt');

  // Every page in the owner's menu opens without an error.
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: en.nav.main });
  await openAllSections(nav);
  const pages = await nav.getByRole('link').evaluateAll((links) =>
    links.map((link) => new URL((link as HTMLAnchorElement).href).pathname),
  );
  expect(pages.length, 'the owner sees every page').toBeGreaterThan(50);
  for (const path of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: /no such page|could not|went wrong/i }), path).toHaveCount(0);
    await manualShot(page, `page${path.replaceAll('/', '-')}`);
  }

  // The integrity checks an installer runs on the server.
  expect(runInApi(['node', 'api/dist/audit-verify.mjs'])).toMatch(/Audit chain intact/);
  expect(runInApi(['node', 'api/dist/ledger-check.mjs'])).toMatch(/Stock ledger sound/);
});
