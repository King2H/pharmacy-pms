import { expect, test, type APIRequestContext } from '@playwright/test';
import { en } from '../../apps/web/src/i18n/en.js';
import { choosePassword, signIn } from '../support/ui.js';

/**
 * The counter (#88): an owner sets up a product with a barcode, a price and opening stock, opens a shift, and
 * sells three items for cash from the keyboard alone: scan, change the quantity, pay, get the change.
 * Follows the first-installation journey, whose administrator is already set up.
 */
test('counter: a three-item cash sale by keyboard', async ({ page }) => {
  // The administrator (separation of duties: no selling) creates the owner.
  await page.goto('/');
  await signIn(page, 'admin', 'administrator password 2026');
  await expect(page.getByRole('navigation')).toBeVisible();
  const admin = await api(page.request);
  const roles: { id: string; code: string }[] = await admin.get('/roles');
  const owner = roles.find((role) => role.code === 'owner');
  const { temporaryPassword } = await admin.post('/users', {
    username: 'selam',
    fullName: 'Selam Bekele',
    roleIds: [owner!.id],
    branchIds: [admin.branchId],
  });
  await admin.post('/auth/logout', {}, 204);

  await page.goto('/');
  await signIn(page, 'selam', temporaryPassword);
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
  await shop.post('/shifts', { drawerId: drawer.id, openingFloat: '500' });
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

  // The stock went down by 12 tablets: a strip of 10, and 2.
  expect(await shop.get(`/products/${productId}/stock`)).toMatchObject({ onHand: 88, sellable: 88 });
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
