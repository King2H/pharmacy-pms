import { expect, test, watchCsp } from '../support/csp.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { api } from '../support/api.js';
import { countSteps, measureTask } from '../support/steps.js';
import { choosePassword, enterTwoStepCode, setUpTwoStep, signIn } from '../support/ui.js';

/**
 * Walkthrough metrics (#173, CA-09): the steps a person takes for the core tasks, counted in the browser and
 * attached to the report (docs/accessibility.md). The cash sale and the day close are counted in the counter
 * journey; here, receiving goods and dispensing a prescription. Follows the earlier journeys: the owner has a
 * product (Panadol, PAN-500) and an open shift.
 */
test('walkthroughs: receiving goods and dispensing a prescription', async ({ page, browser }, testInfo) => {
  // Two sign-ins, each needing a fresh code from the authenticator.
  test.setTimeout(180_000);
  await countSteps(page);
  await page.goto('/login');
  await page.getByRole('button', { name: 'English' }).click();
  await signIn(page, 'selam', 'owner password 2026');
  await enterTwoStepCode(page, en, 'selam');
  await expect(page.getByRole('navigation', { name: en.nav.main })).toBeVisible();
  const shop = await api(page.request);

  // Receiving goods without a purchase order: the supplier, one product with its batch, then posting it.
  await shop.post('/suppliers', { name: 'Ethio Pharma Import' });
  await page.goto('/goods-receipts/new');
  const receiving = await measureTask(page, testInfo, 'receive goods');
  await page.getByRole('combobox', { name: 'Supplier' }).fill('ethio');
  await page.getByRole('option', { name: /Ethio Pharma Import/ }).click();
  await page.getByLabel(en.goodsReceipts.invoiceNo).fill('INV-2001');
  await page
    .getByRole('group', { name: en.goodsReceipts.invoiceDate })
    .getByRole('button', { name: en.dates.today })
    .click();
  await page.getByLabel(en.productPicker.label).fill('PAN-500');
  await page.keyboard.press('Enter');
  const panadol = 'Panadol (PAN-500)';
  // Strips of 10, at the cost of the opening stock (1.20 a tablet).
  await page.getByLabel(`Paid quantity of ${panadol}`).fill('50');
  await page.getByLabel(`Cost per unit of ${panadol}`).fill('12.00');
  await page.getByLabel(`Batch of ${panadol}`).fill('PA2601');
  await page.getByLabel(`Expiry of ${panadol}`).fill('12/2028');
  await page.getByRole('button', { name: en.goodsReceipts.saveDraft }).click();
  await expect(page.getByRole('heading', { name: /^Goods receipt / })).toBeVisible();
  const confirm = page.getByLabel(en.goodsReceipts.confirmWarnings);
  if (await confirm.isVisible()) await confirm.check();
  await page.getByRole('button', { name: en.goodsReceipts.post }).click();
  await expect(page.getByText(en.goodsReceipts.statuses.posted).first()).toBeVisible();
  await receiving.stop('One product line, without a purchase order; the supplier found by search.');

  // Dispensing in two steps (pos.counter_mode two_step): the counter prepares an order from the prescription, a
  // pharmacist verifies it, the cash desk takes payment.
  await shop.put('/settings/pos.counter_mode', { scope: 'organization', value: 'two_step' });
  await shop.post('/imports/products', {
    rows: [{ internal_code: 'AMX-500', brand_name: 'Amoxil', category: 'medicine', product_class: 'rx' }],
    create: { generics: [], manufacturers: [] },
  });
  const amoxil = (await shop.get('/products?search=AMX-500')).products[0];
  const capsule = await shop.post(`/products/${amoxil.id}/units`, { nameEn: 'Capsule', factor: 1 });
  await shop.post(`/products/${amoxil.id}/units/${capsule.id}/prices`, { price: '5' });
  await shop.post('/imports/opening-stock', {
    rows: [{ product_code: 'AMX-500', quantity: '200', batch_no: 'AM2601', expiry: '2028-06', unit_cost: '2.00' }],
  });
  const patient = await shop.post('/patients', { fullName: 'Almaz Kebede', sex: 'female', ageYears: 34 });
  await shop.put(`/patients/${patient.id}/allergy-status`, { status: 'no_known' });
  const prescriber = await shop.post('/prescribers', { fullName: 'Dr Dawit Haile', profession: 'physician' });
  await shop.post('/prescriptions', {
    patientId: patient.id,
    prescriberId: prescriber.id,
    issueDate: new Date().toISOString().slice(0, 10),
    kind: 'normal',
    items: [{ productId: amoxil.id, quantity: 21, refills: 0 }],
  });
  const roles: { id: string; code: string }[] = await shop.get('/roles');
  const pharmacist = await shop.post('/users', {
    username: 'hana',
    fullName: 'Hana Tesfaye',
    qualification: 'pharmacist',
    professionalLicenceNo: 'PH-0001',
    language: 'en',
    roleIds: [roles.find((role) => role.code === 'pharmacist')!.id],
    branchIds: [shop.branchId],
  });

  await page.goto('/dispensing-orders/new');
  const preparing = await measureTask(page, testInfo, 'prepare a dispensing order');
  await page.getByRole('combobox', { name: en.counter.rx.find }).fill('almaz');
  await page.getByRole('option', { name: /RX-/ }).click();
  await page.getByLabel(en.productPicker.label).fill('AMX-500');
  await page.keyboard.press('Enter');
  await page.getByLabel('Quantity of Amoxil').fill('21');
  await page.getByRole('button', { name: en.orders.sendToVerify }).click();
  const waiting = page.getByRole('status').filter({ hasText: /is waiting for a pharmacist/ });
  await expect(waiting).toBeVisible();
  await preparing.stop('From the prescription, found by the patient’s name; one product.');
  const orderNumber = /B01-DO-\d{4}-\d{6}/.exec(await waiting.innerText())![0];

  // The pharmacist, at their own computer.
  const pharmacy = await browser.newContext({ ignoreHTTPSErrors: true });
  const deskViolations = await watchCsp(pharmacy);
  const desk = await pharmacy.newPage();
  await countSteps(desk);
  await desk.goto('/login');
  await desk.getByRole('button', { name: 'English' }).click();
  await signIn(desk, 'hana', pharmacist.temporaryPassword);
  await setUpTwoStep(desk, en, 'hana');
  await choosePassword(desk, en, pharmacist.temporaryPassword, 'pharmacist password 2026');
  await desk.goto('/dispensing-orders');
  const verifying = await measureTask(desk, testInfo, 'verify a dispensing order');
  await desk.getByRole('link', { name: orderNumber }).click();
  const form = desk.getByRole('form', { name: en.orders.verifyTitle });
  await form.getByLabel(en.allergyCheck.ackNoKnown).check();
  await form.getByRole('button', { name: en.orders.verify }).click();
  await expect(form).toBeHidden();
  await verifying.stop('From the list of open orders; no counselling note.');
  await pharmacy.close();
  expect(deskViolations, "the pharmacist's page broke the Content Security Policy").toEqual([]);

  // The cash desk takes payment for the verified order.
  await page.goto('/dispensing-orders');
  const paying = await measureTask(page, testInfo, 'take payment for a dispensing order');
  await page.getByRole('link', { name: orderNumber }).click();
  await page.getByRole('link', { name: en.orders.takePayment }).click();
  await expect(page.getByLabel(en.counter.totals)).toContainText('ETB 105.00');
  await page.keyboard.press('F8');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: /Sale B01-SAL-\d{4}-\d{6} completed/ })).toBeVisible();
  await paying.stop('Cash, the exact amount.');
});
