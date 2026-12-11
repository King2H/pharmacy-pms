import { addDays, businessDate } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let sellableId: string;
let buyer: Signed;
let pricer: Signed;
let auditor: Signed;
let cashier: Signed;
let supplierId: string;
let categoryId: string;
let productId: string;
let capsuleId: string;
let boxId: string;

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  const branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage', 'catalog.manage'] });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'pricer', { branchIds: [branchId], permissions: ['prices.change'] });
  pricer = await signIn(app, 'pricer');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell'] });
  cashier = await signIn(app, 'cashier');
  supplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id;
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, buyer, 'post', '/products').send({ brandName: 'Amoxil 500', categoryId, productClass: 'rx' })
  ).body.id;
  capsuleId = (await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Capsule', factor: 1 })).body
    .id;
  boxId = (await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Box', factor: 100 })).body.id;
  await setPrice(capsuleId, '6');
  await setPrice(boxId, '550');
});

async function setPrice(unitId: string, price: string) {
  const response = await as(app, pricer, 'post', `/products/${productId}/units/${unitId}/prices`).send({ price });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body;
}

let batch = 0;
/** Posts a receipt of 10 boxes at this cost per box. */
async function receive(unitCost: string) {
  batch += 1;
  const created = await as(app, buyer, 'post', '/goods-receipts').send({
    supplierId,
    supplierInvoiceNo: `INV-${batch}`,
    invoiceDate: today(),
    lines: [
      {
        productUnitId: boxId,
        batchNo: `B${batch}`,
        expiry: addDays(today(), 730),
        paidQty: 10,
        unitCost,
        locationId: sellableId,
      },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const posted = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
}

const reviews = async () => {
  const response = await as(app, pricer, 'get', '/price-reviews');
  expect(response.status).toBe(200);
  return response.body;
};

const keep = (baseUnitCost: string) =>
  as(app, pricer, 'post', `/products/${productId}/price-review`).send({ baseUnitCost });

describe('the cost pricing reads', () => {
  it('is the newest lot bought at a cost, with the cost before it', async () => {
    const path = `/products/${productId}/cost`;
    expect((await as(app, pricer, 'get', path)).body).toEqual({
      baseUnitCost: null,
      previousBaseUnitCost: null,
      changePercent: null,
      receivedAt: null,
    });
    await receive('450');
    expect((await as(app, pricer, 'get', path)).body).toMatchObject({
      baseUnitCost: '4.5000',
      previousBaseUnitCost: null,
      changePercent: null,
    });
    await receive('500');
    const cost = await as(app, auditor, 'get', path);
    expect(cost.status).toBe(200);
    expect(cost.body).toMatchObject({ baseUnitCost: '5.0000', previousBaseUnitCost: '4.5000', changePercent: '11.11' });
    expect((await as(app, cashier, 'get', path)).status).toBe(403);
  });

  it('checks a new price against the markup cap over the real cost', async () => {
    expect((await as(app, pricer, 'put', `/markup-caps/${categoryId}`).send({ maxMarkupPercent: '25' })).status).toBe(
      200,
    );
    expect((await setPrice(capsuleId, '6')).markup).toEqual({ status: 'no_cost', capPercent: '25.00' });
    await receive('450');
    expect((await setPrice(capsuleId, '5.60')).markup).toMatchObject({ status: 'within_cap', maxPrice: '5.62' });
    expect((await setPrice(boxId, '600')).markup).toMatchObject({ status: 'above_cap', markupPercent: '33.33' });
  });
});

describe('price review', () => {
  it('lists nothing while the prices fit the first cost', async () => {
    await receive('450');
    expect(await reviews()).toEqual({ thresholdPercent: 5, items: [] });
  });

  it('lists a product when its cost moves by the threshold, until its prices are kept', async () => {
    await receive('450');
    await receive('500');
    const listed = await reviews();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      productId,
      brandName: 'Amoxil 500',
      baseUnitCost: '5.0000',
      previousBaseUnitCost: '4.5000',
      changePercent: '11.11',
      reasons: ['cost_changed'],
      units: [
        { unitId: capsuleId, cost: '5.00', price: '6.00', markupPercent: '20.00', belowCost: false, aboveCap: false },
        { unitId: boxId, cost: '500.00', price: '550.00', markupPercent: '10.00', belowCost: false, maxPrice: null },
      ],
    });

    const stale = await keep('4.5');
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: 'COST_CHANGED', details: { baseUnitCost: '5.0000' } });
    expect((await keep('5')).status).toBe(204);
    expect((await reviews()).items).toEqual([]);
    const audit = await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('action', '=', 'price.reviewed')
      .orderBy('seq')
      .execute();
    expect(audit).toEqual([{ entity_id: productId, data: { baseUnitCost: '5.0000', previousBaseUnitCost: '4.5000' } }]);

    // A later cost asks again; a new price settles it.
    await receive('620');
    expect((await reviews()).items[0].reasons).toEqual(['cost_changed', 'below_cost']);
    await setPrice(boxId, '700');
    expect((await reviews()).items).toEqual([]);
  });

  it('uses the threshold setting, and flags units above the cap or with no price', async () => {
    await writeSetting(db, {
      key: 'pricing.review_cost_change_percent',
      value: 20,
      branchId: null,
      actor: { userId: null, branchId: null, ip: null },
    });
    await receive('450');
    await as(app, pricer, 'put', `/markup-caps/${categoryId}`).send({ maxMarkupPercent: '25' });
    const strip = await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Strip', factor: 10 });
    expect(strip.status).toBe(201);
    await receive('500');
    const [item] = (await reviews()).items;
    expect(item.reasons).toEqual(['no_price']);
    // The capsule at 6.00 over a cost of 5.00 is within 25 %; the cap is shown for each unit.
    expect(item.units.map((u: { maxPrice: string }) => u.maxPrice)).toEqual(['6.25', '62.50', '625.00']);
  });

  it('is for prices.change, and keeping needs a known cost', async () => {
    expect((await as(app, auditor, 'get', '/price-reviews')).status).toBe(403);
    expect(
      (await as(app, buyer, 'post', `/products/${productId}/price-review`).send({ baseUnitCost: '1' })).status,
    ).toBe(403);
    const none = await keep('1');
    expect(none.status).toBe(404);
    expect((await keep('1.23456')).status).toBe(400);
  });
});
