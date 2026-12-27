import { expect, test, type APIRequestContext } from '@playwright/test';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { addUser, choosePassword, enterTwoStepCode, setUpTwoStep, signIn } from '../support/ui.js';

/**
 * The counter (#88): an owner sets up a product with a barcode, a price and opening stock, opens a shift, and
 * sells three items for cash from the keyboard alone: scan, change the quantity, pay, get the change. Then a
 * discounted sale (#89): a percent off the line and an amount off the sale, within the owner's limit (none). The
 * first sale's receipt (#90) prints with F9, labelled internal; printing it again makes a COPY. A sale is held and
 * recalled (#91); then the second sale is voided and part of the first taken back to Quarantine (#92).
 * Follows the first-installation journey, whose administrator is already set up.
 */
test('counter: a three-item cash sale by keyboard', async ({ page }) => {
  // The browser's print dialog is counted instead of opened.
  await page.addInitScript(() => {
    const counted = window as unknown as { printed: number };
    counted.printed = 0;
    window.print = () => {
      counted.printed += 1;
    };
  });
  const printed = () => page.evaluate(() => (window as unknown as { printed: number }).printed);
  // The administrator (separation of duties: no selling) adds the owner on the Users page.
  await page.goto('/');
  await signIn(page, 'admin', 'administrator password 2026');
  await enterTwoStepCode(page, en, 'admin');
  await expect(page.getByRole('navigation')).toBeVisible();
  const temporaryPassword = await addUser(page, en, {
    username: 'selam',
    fullName: 'Selam Bekele',
    role: 'Owner / Manager',
  });
  await page.getByRole('button', { name: en.nav.logout }).click();

  await page.goto('/');
  await signIn(page, 'selam', temporaryPassword);
  // An owner sets prices: two-step sign-in first (#170), then their own password.
  await setUpTwoStep(page, am, 'selam');
  await expect(page.getByRole('heading', { name: am.auth.changePasswordTitle })).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await choosePassword(page, en, temporaryPassword, 'owner password 2026');

  // What a pharmacy has before its first sale: a product with a barcode and a price, stock, and a cash drawer.
  const shop = await api(page.request);
  await shop.post('/imports/products', {
    rows: [{ internal_code: 'PAN-500', brand_name: 'Panadol', category: 'medicine', product_class: 'otc' }],
    create: { generics: [], manufacturers: [] },
  });
  const { products } = await shop.get('/products?search=PAN-500');
  const productId: string = products[0].id;
  const tablet = await shop.post(`/products/${productId}/units`, { nameEn: 'Tablet', factor: 1 });
  const strip = await shop.post(`/products/${productId}/units`, { nameEn: 'Strip', factor: 10 });
  const scanned = await shop.post(`/products/${productId}/units/${strip.id}/barcodes`, { generate: true });
  await shop.post(`/products/${productId}/units/${tablet.id}/prices`, { price: '2.50' });
  await shop.post(`/products/${productId}/units/${strip.id}/prices`, { price: '24.00' });
  await shop.post('/imports/opening-stock', {
    rows: [{ product_code: 'PAN-500', quantity: '100', batch_no: 'PA2501', expiry: '2028-12', unit_cost: '1.20' }],
  });
  const drawer = await shop.post('/cash-drawers', { name: 'Till 1' });
  const shift = await shop.post('/shifts', { drawerId: drawer.id, openingFloat: '500' });
  const barcode: string = scanned.barcodes[0].barcode;

  // The counter, from the menu.
  const nav = page.getByRole('navigation', { name: en.nav.main });
  await nav.getByRole('button', { name: en.nav.sections.sales }).click();
  await nav.getByRole('link', { name: en.nav.counter }).click();
  const find = page.getByLabel(en.productPicker.label);
  await expect(find).toBeFocused();

  const started = Date.now();
  // A strip is scanned by its barcode; tablets are found by the product's code (the smallest unit).
  await page.keyboard.type(barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Unit of Panadol').first()).toHaveValue(strip.id);
  await find.fill('PAN-500');
  await page.keyboard.press('Enter');
  const tablets = page.getByRole('row', { name: /Panadol/ }).nth(1);
  await expect(tablets.getByLabel('Unit of Panadol')).toHaveValue(tablet.id);
  // F3: the last line's quantity (two tablets); Enter goes back to the search.
  await page.keyboard.press('F3');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await expect(find).toBeFocused();
  await expect(page.getByLabel(en.counter.totals)).toContainText('ETB 29.00');

  // F8: the cash given; the change shows as it is typed, Enter completes.
  await page.keyboard.press('F8');
  await page.keyboard.type('50');
  await expect(page.getByText('Change: ETB 21.00')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: /Sale B01-SAL-\d{4}-000001 completed/ })).toContainText(
    'ETB 29.00, change ETB 21.00',
  );
  expect(Date.now() - started, 'a three-item sale takes under 15 seconds').toBeLessThan(15_000);
  await expect(find).toBeFocused();

  // F9: its receipt prints at once, at the branch's 80 mm, in the language of printed documents (Amharic by
  // default), labelled as an internal receipt.
  await page.keyboard.press('F9');
  const receipt = page.getByRole('region', { name: am.receipts.printedLabel });
  await expect(receipt).toHaveClass(/receipt-80/);
  await expect(receipt).toContainText(am.receipts.internal);
  await expect.poll(printed).toBe(1);
  await expect(receipt).not.toContainText(am.receipts.copy);
  await page.getByRole('button', { name: en.receipts.printCopy }).click();
  await expect(receipt).toContainText(am.receipts.copy);
  await expect.poll(printed).toBe(2);
  await page.getByRole('link', { name: en.receipts.backToCounter }).click();
  await expect(find).toBeFocused();

  // A strip at 10% off (F6), and 1 birr off the sale (F7): 24 − 2.40 − 1 = 20.60.
  await page.keyboard.type(barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Discount on Panadol')).toBeVisible();
  await page.keyboard.press('F6');
  await page.keyboard.type('10%');
  await page.keyboard.press('Enter');
  await page.keyboard.press('F7');
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(en.counter.totals)).toContainText('ETB 20.60');

  // F10 holds it with a note, and the counter is free; F1 finds it again and recalls it, discounts and all.
  await page.keyboard.press('F10');
  await page.keyboard.type('blue cap');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Sale held: blue cap' })).toBeVisible();
  await expect(page.getByLabel('Discount on Panadol')).toBeHidden();
  await page.keyboard.press('F1');
  await page.keyboard.type('blue');
  const held = page.getByRole('table', { name: en.held.list });
  await held.getByRole('button', { name: 'Recall blue cap' }).click();
  await expect(page.getByLabel('Discount on Panadol')).toHaveValue('10%');
  await expect(page.getByLabel(en.counter.totals)).toContainText('ETB 20.60');
  await page.keyboard.press('F8');
  await page.keyboard.press('Enter');
  const second = page.getByRole('status').filter({ hasText: /Sale B01-SAL-\d{4}-000002 completed/ });
  await expect(second).toContainText('ETB 20.60');

  // The stock went down by 22 tablets: two strips of 10, and 2.
  expect(await shop.get(`/products/${productId}/stock`)).toMatchObject({ onHand: 78, sellable: 78 });
  const numberOf = async (status: typeof second) => /B01-SAL-\d{4}-\d{6}/.exec(await status.innerText())![0];
  const secondNumber = await numberOf(second);

  // Returns and voids (#92): the second sale is voided in its open shift; its strip goes back on the shelf.
  await nav.getByRole('link', { name: en.nav.saleReturns }).click();
  await page.getByLabel(en.saleReturns.number).fill(secondNumber.toLowerCase());
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `Sale ${secondNumber}` })).toBeVisible();
  await page.getByLabel(en.saleReturns.voidReason).fill('Rang up by mistake');
  await page.getByRole('button', { name: `Void ${secondNumber}` }).click();
  await expect(page.getByText(/Voided as B01-VOD-\d{4}-000001 by Selam Bekele/)).toBeVisible();
  expect(await shop.get(`/products/${productId}/stock`)).toMatchObject({ onHand: 88, sellable: 88 });

  // The first sale's two tablets come back from the customer: to Quarantine, refunded in cash.
  const firstNumber = secondNumber.replace(/000002$/, '000001');
  await page.getByLabel(en.saleReturns.number).fill(firstNumber);
  await page.keyboard.press('Enter');
  await page.getByLabel('Quantity of Panadol (Tablet) to take back').fill('2');
  await page.getByLabel(en.saleReturns.reason).fill('Customer brought them back sealed');
  await page.getByRole('button', { name: en.saleReturns.return }).click();
  await expect(page.getByText(/Return B01-SRT-\d{4}-000001: refund ETB 5\.00 by Cash\./)).toBeVisible();
  expect(await shop.get(`/products/${productId}/stock`)).toMatchObject({ onHand: 90, sellable: 88 });

  // Credit (#93): a clinic buys a strip, 20 birr on its account and 4 in cash; the customer is found by search.
  const clinic = await shop.post('/customers', { name: 'Bole Clinic', creditLimit: '500' });
  await nav.getByRole('link', { name: en.nav.counter }).click();
  await expect(find).toBeFocused();
  await page.keyboard.type(barcode);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(en.counter.totals)).toContainText('ETB 24.00');
  await page.getByRole('button', { name: 'Add Customer credit' }).click();
  const onCredit = page.getByRole('group', { name: 'Customer credit' });
  await page.getByRole('group', { name: 'Cash' }).getByLabel(en.counter.amount).fill('4');
  await onCredit.getByLabel(en.counter.amount).fill('20');
  await onCredit.getByLabel(en.counter.findCustomer).fill('bole');
  await onCredit.getByRole('button', { name: /Bole Clinic/ }).click();
  await expect(onCredit).toContainText('Owes ETB 0.00 of a ETB 500.00 limit: ETB 500.00 left.');
  await page.getByRole('button', { name: en.counter.complete }).click();
  await expect(page.getByRole('status').filter({ hasText: /Sale B01-SAL-\d{4}-000003 completed/ })).toBeVisible();
  expect(await shop.get(`/customers/${clinic.id}/credit`)).toMatchObject({ balance: '20.00', available: '480.00' });

  // Its statement, from the customer list.
  await nav.getByRole('button', { name: en.nav.sections.finance }).click();
  await nav.getByRole('link', { name: en.nav.customers }).click();
  await page.getByRole('link', { name: 'Statement of Bole Clinic' }).click();
  await expect(page.getByRole('heading', { name: `Statement of Bole Clinic (${clinic.code})` })).toBeVisible();
  await expect(page.getByRole('row', { name: /Owed at the end/ })).toContainText('ETB 20.00');

  // Day close (#94): once the shift is counted, the manager closes the day; what comes later is dated the next day.
  await shop.post(`/shifts/${shift.id}/close`, { denominations: { '200': 2, '100': 1 }, varianceNote: 'E2E count' });
  await nav.getByRole('link', { name: en.nav.dayClose }).click();
  await expect(page.getByText(en.dayClose.open)).toBeVisible();
  const methods = page.getByRole('table').first();
  await expect(methods.getByRole('row', { name: /Cash/ })).toBeVisible();
  await expect(methods.getByRole('row', { name: /Customer credit/ })).toContainText('ETB 20.00');
  await page.getByRole('button', { name: en.dayClose.close }).click();
  await page.getByRole('button', { name: en.dayClose.closeConfirmed }).click();
  await expect(page.getByText(/Closed by Selam Bekele: nothing more is dated on this day/)).toBeVisible();
  const closedDay = (await shop.get('/day-close')).businessDate as string;
  const next = await shop.post('/shifts', { drawerId: drawer.id, openingFloat: '0' });
  expect(next.businessDate > closedDay, 'a shift opened after the close is dated the next day').toBe(true);
});

/** JSON calls as the signed-in user, with the CSRF token their session gives. */
async function api(request: APIRequestContext) {
  const session = await (await request.get('/api/v1/auth/session')).json();
  const headers = { 'X-CSRF-Token': session.csrfToken };
  return {
    branchId: session.branch.id as string,
    async get(path: string) {
      const response = await request.get(`/api/v1${path}`);
      expect(response.status(), `GET ${path}: ${await response.text()}`).toBe(200);
      return response.json();
    },
    async post(path: string, data: object, status?: number) {
      const response = await request.post(`/api/v1${path}`, { headers, data });
      expect([status ?? 200, status ?? 201], `POST ${path}: ${await response.text()}`).toContain(response.status());
      return response.status() === 204 ? null : response.json();
    },
  };
}
