import { randomUUID } from 'node:crypto';
import {
  addDays,
  businessDate,
  type SlowStock,
  type StockMovements,
  type StockOnHand,
  type StockValuationResponse,
} from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from './index.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let owner_: Signed;
let storekeeper: Signed;
let cashier: Signed;
let managerId: string;
let categoryId: string;
let cashMethod: string;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';
const START = () => addDays(today(), -60);

/** A lot of `quantity` tablets expiring `days` from today, at `cost` a tablet, received 60 days ago (opening stock). */
const receive = (productId: string, batchNo: string, quantity: number, days: number, at: string, cost: string) =>
  withTransaction(
    db,
    async (tx) =>
      (
        await receiveStock(tx, {
          branchId,
          businessDate: addDays(today(), -60),
          docType: 'OPN',
          docId: OPENING,
          source: 'opening',
          movementType: 'opening',
          userId: managerId,
          lines: [
            {
              productId,
              batchNo,
              expiry: { date: addDays(today(), days), precision: 'day' },
              mfgDate: null,
              locationId: at,
              baseQuantity: quantity,
              unitCost: cost,
            },
          ],
        })
      )[0] as string,
  );

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['catalog.manage', 'prices.change', 'day.close'],
  });
  await addStaff(db, 'owner', { branchIds: [branchId], permissions: ['reports.all', 'costs.view'] });
  owner_ = await signIn(app, 'owner');
  await addStaff(db, 'storekeeper', { branchIds: [branchId], permissions: ['reports.stock'] });
  storekeeper = await signIn(app, 'storekeeper');
  await addStaff(db, 'cashier', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'pos.void', 'pos.return', 'shift.own', 'rx.dispense'],
    qualification: 'pharmacist',
  });
  cashier = await signIn(app, 'cashier');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  cashMethod = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow())
    .id;
});

const manager = () => signIn(app, 'manager');

/** A product with a tablet and a strip of 10. */
const product = async (brandName: string, tablet: string, strip: string) => {
  const who = await manager();
  const res = await as(app, who, 'post', '/products').send({ brandName, categoryId, productClass: 'otc' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  const unit = async (nameEn: string, factor: number, price: string) => {
    const added = await as(app, who, 'post', `/products/${id}/units`).send({ nameEn, factor, isSellable: true });
    await as(app, who, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price });
    return added.body.id as string;
  };
  return { id, tablet: await unit('Tablet', 1, tablet), strip: await unit('Strip', 10, strip) };
};

const sell = async (lines: { unitId: string; quantity: number }[], amount: string, who: Signed = cashier) => {
  const res = await as(app, who, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    lines,
    payments: [{ methodId: cashMethod, amount }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
};

const movements = (who: Signed, query: Record<string, string>) =>
  as(app, who, 'get', '/stock-movements').query({ from: START(), to: today(), ...query });
const slow = (who: Signed, query: Record<string, string> = {}) =>
  as(app, who, 'get', '/slow-stock').query({ from: START(), to: today(), ...query });

/**
 * Sixty days ago: Panadol 40 tablets (lot A, cost 2) and 20 (lot B, cost 3, nearer expiry), Dusty 30 at 4 and Old 10
 * at 5. Today: Panadol sells two strips (lot B) and three tablets (lot A), and a strip that is voided; Old sells one
 * tablet; Dusty sells nothing.
 */
const aShop = async () => {
  const panadol = await product('Panadol', '5', '45');
  const dusty = await product('Dusty', '9', '80');
  const old = await product('Old', '9', '80');
  const lotA = await receive(panadol.id, 'A', 40, 365, locations.sellable, '2');
  const lotB = await receive(panadol.id, 'B', 20, 100, locations.sellable, '3');
  await receive(dusty.id, 'D', 30, 40, locations.sellable, '4');
  await receive(old.id, 'O', 10, 500, locations.sellable, '5');
  const till = (await as(app, await manager(), 'post', '/cash-drawers').send({ name: 'Till' })).body.id as string;
  expect((await as(app, cashier, 'post', '/shifts').send({ drawerId: till, openingFloat: '100' })).status).toBe(201);
  const first = await sell([{ unitId: panadol.strip, quantity: 2 }], '90');
  await sell([{ unitId: panadol.tablet, quantity: 3 }], '15');
  const voided = await sell([{ unitId: panadol.strip, quantity: 1 }], '45');
  expect((await as(app, cashier, 'post', `/sales/${voided.id}/void`).send({ reason: 'Rang up twice' })).status).toBe(
    200,
  );
  await sell([{ unitId: old.tablet, quantity: 1 }], '9');
  return { panadol, dusty, old, lotA, lotB, first };
};

const onHand = async (productId: string) => {
  const res = await as(app, owner_, 'get', `/products/${productId}/stock`);
  expect(res.status).toBe(200);
  return res.body as StockOnHand;
};

describe('GET /stock-movements', () => {
  it("lists a product's movements with a running balance that closes on the stock on hand", async () => {
    const { panadol, first } = await aShop();
    const res = await movements(owner_, { productId: panadol.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const history = res.body as StockMovements;
    expect(history).toMatchObject({
      product: { id: panadol.id, brandName: 'Panadol' },
      branch: { id: branchId },
      lot: null,
      costsShown: true,
      opening: 0,
      totalIn: 70,
      totalOut: 33,
      closing: 37,
      truncated: false,
    });
    expect(history.closing).toBe((await onHand(panadol.id)).onHand);
    expect(history.rows.at(-1)?.balance).toBe(history.closing);
    expect(history.rows.map((r) => [r.movementType, r.quantityIn, r.quantityOut, r.balance])).toEqual([
      ['opening', 40, 0, 40],
      ['opening', 20, 0, 60],
      ['sale', 0, 20, 40],
      ['sale', 0, 3, 37],
      ['sale', 0, 10, 27],
      ['void', 10, 0, 37],
    ]);
    const sale = history.rows[2];
    expect(sale?.document).toMatchObject({ type: 'SAL', id: first.id, number: expect.any(String) });
    expect(sale).toMatchObject({ lot: { batchNo: 'B' }, unitCost: '3.0000', value: '-60.0000' });
    expect(history.rows[5]?.document.number).toEqual(expect.any(String));
  });

  it('starts from the balance before the period, and follows one lot', async () => {
    const { panadol, lotA } = await aShop();
    const today_ = (await movements(owner_, { productId: panadol.id, from: today() })).body as StockMovements;
    expect([today_.opening, today_.rows.length, today_.closing]).toEqual([60, 4, 37]);
    const lot = (await movements(owner_, { productId: panadol.id, lotId: lotA })).body as StockMovements;
    const held = (await onHand(panadol.id)).lots.filter((l) => l.lotId === lotA);
    expect(lot.lot).toMatchObject({ id: lotA, batchNo: 'A' });
    expect(lot.closing).toBe(held.reduce((sum, l) => sum + l.quantity, 0));
    expect(lot.rows.every((r) => r.lot.id === lotA)).toBe(true);
  });

  it('shows costs only with costs.view and is closed to the cashier', async () => {
    const { panadol, dusty, lotA } = await aShop();
    const plain = (await movements(storekeeper, { productId: panadol.id })).body as StockMovements;
    expect(plain.costsShown).toBe(false);
    expect(plain.rows.every((r) => r.unitCost === null && r.value === null)).toBe(true);
    expect((await movements(cashier, { productId: panadol.id })).status).toBe(403);
    expect((await movements(owner_, { productId: dusty.id, lotId: lotA })).status).toBe(404);
    expect((await movements(owner_, { productId: randomUUID() })).status).toBe(404);
    expect((await movements(owner_, { productId: panadol.id, from: today(), to: START() })).status).toBe(400);
  });
});

describe('GET /slow-stock', () => {
  it('lists slow stock, nearest expiry first, valued as the stock valuation values it', async () => {
    const { dusty, old } = await aShop();
    const res = await slow(owner_);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = res.body as SlowStock;
    expect(report).toMatchObject({ days: 90, salesShare: 25, costsShown: true, scope: 'branch' });
    expect(report.rows).toEqual([
      expect.objectContaining({
        product: expect.objectContaining({ id: dusty.id }),
        reasons: ['low_sales'],
        quantity: 30,
        value: '120.0000',
        lastSaleDate: null,
        daysWithoutSale: 60,
        soldInPeriod: 0,
        daysOfCover: null,
        nearestExpiry: { date: addDays(today(), 40), precision: 'day' },
      }),
      expect.objectContaining({
        product: expect.objectContaining({ id: old.id }),
        reasons: ['low_sales'],
        quantity: 9,
        value: '45.0000',
        lastSaleDate: today(),
        daysWithoutSale: 0,
        soldInPeriod: 1,
        daysOfCover: 549,
      }),
    ]);
    expect(report.totals).toEqual({ products: 2, quantity: 39, value: '165.0000' });

    const valuation = (await as(app, owner_, 'get', '/stock-valuation').query({ groupBy: 'product' }))
      .body as StockValuationResponse;
    for (const row of report.rows) {
      expect(row.value).toBe(valuation.rows.find((v) => v.product?.id === row.product.id)?.value);
    }
  });

  it('takes the days without a sale from the query, and hides values without costs.view', async () => {
    const { dusty } = await aShop();
    const strict = (await slow(owner_, { days: '30' })).body as SlowStock;
    expect(strict.rows.find((r) => r.product.id === dusty.id)?.reasons).toEqual(['no_sale', 'low_sales']);
    const plain = (await slow(storekeeper)).body as SlowStock;
    expect(plain.costsShown).toBe(false);
    expect(plain.totals.value).toBeNull();
    expect(plain.rows.every((r) => r.value === null)).toBe(true);
    expect((await slow(cashier)).status).toBe(403);
    const ahead = (await slow(owner_, { to: addDays(today(), 20) })).body as SlowStock;
    expect(ahead).toMatchObject({ to: today(), totals: { products: 2, value: '165.0000' } });
    expect((await slow(owner_, { scope: 'all' })).body).toMatchObject({ branch: null, totals: { products: 2 } });
  });
});
