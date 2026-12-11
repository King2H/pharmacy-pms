import { addDays, businessDate, type StockValuationResponse } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { postMovements, receiveStock, reconcileLedger } from './ledger.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let auditor: Signed;
let cashier: Signed;
let managerId: string;
const categories: Record<'medicine' | 'cosmetic', string> = { medicine: '', cosmetic: '' };
const products: Record<'amoxil' | 'lotion', string> = { amoxil: '', lotion: '' };
const lots: Record<'amoxil' | 'lotion', string> = { amoxil: '', lotion: '' };

const today = () => businessDate(new Date());
const daysAgo = (days: number) => addDays(today(), -days);
const DOC = '00000000-0000-7000-8000-000000000001';

/** A lot of `quantity` base units at `unitCost`, received `days` ago. */
const receive = (productId: string, batchNo: string, quantity: number, unitCost: string, days: number, at: string) =>
  withTransaction(
    db,
    async (tx) =>
      (
        await receiveStock(tx, {
          branchId,
          businessDate: daysAgo(days),
          docType: 'OPN',
          docId: DOC,
          source: 'opening',
          movementType: 'opening',
          userId: managerId,
          lines: [
            {
              productId,
              batchNo,
              expiry: { date: addDays(today(), 400), precision: 'day' },
              mfgDate: null,
              locationId: at,
              baseQuantity: quantity,
              unitCost,
            },
          ],
        })
      )[0] as string,
  );

/** Takes `quantity` out of a lot at a location, `days` ago. */
const takeOut = (lotId: string, locationId: string, quantity: number, unitCost: string, days: number) =>
  withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        {
          branchId,
          lotId,
          locationId,
          qtyDelta: -quantity,
          movementType: 'adjustment',
          unitCost,
          docType: 'ADJ',
          docId: DOC,
          docLineId: null,
          businessDate: daysAgo(days),
        },
      ],
      managerId,
    ),
  );

const valuation = async (query: Record<string, string> = {}) => {
  const res = await as(app, auditor, 'get', '/stock-valuation').query(query);
  expect(res.status).toBe(200);
  return res.body as StockValuationResponse;
};

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  const manager = await signIn(app, 'manager');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  for (const code of ['medicine', 'cosmetic'] as const) {
    categories[code] = (
      await db.selectFrom('product_category').select('id').where('code', '=', code).executeTakeFirstOrThrow()
    ).id;
  }
  const product = async (brandName: string, categoryId: string, productClass: string) =>
    (await as(app, manager, 'post', '/products').send({ brandName, categoryId, productClass })).body.id as string;
  products.amoxil = await product('Amoxil 500', categories.medicine, 'rx');
  products.lotion = await product('Aloe lotion', categories.cosmetic, 'otc');

  // Ten days ago 100 Amoxil at 2.50 come into the store; five days ago 40 lotions at 4.00 into the dispensary.
  // Three days ago 30 Amoxil leave; today 10 lotions leave.
  lots.amoxil = await receive(products.amoxil, 'AM1', 100, '2.5000', 10, locations.store);
  lots.lotion = await receive(products.lotion, 'AL1', 40, '4.0000', 5, locations.sellable);
  await takeOut(lots.amoxil, locations.store, 30, '2.5000', 3);
  await takeOut(lots.lotion, locations.sellable, 10, '4.0000', 0);
});

describe('stock valuation at cost', () => {
  it('rebuilds the value at the close of any past business date from the ledger', async () => {
    expect((await valuation({ asOf: daysAgo(11) })).total).toEqual({ lots: 0, quantity: 0, value: '0.0000' });
    expect((await valuation({ asOf: daysAgo(6) })).total).toEqual({ lots: 1, quantity: 100, value: '250.0000' });
    expect((await valuation({ asOf: daysAgo(4) })).total).toEqual({ lots: 2, quantity: 140, value: '410.0000' });
    const yesterday = await valuation({ asOf: daysAgo(1) });
    expect(yesterday.asOf).toBe(daysAgo(1));
    expect(yesterday.total).toEqual({ lots: 2, quantity: 110, value: '335.0000' });

    const now = await valuation();
    expect(now.asOf).toBe(today());
    expect(now.groupBy).toBe('product');
    expect(now.total).toEqual({ lots: 2, quantity: 100, value: '295.0000' });
    expect(now.rows.map((row) => [row.product?.brandName, row.category?.code, row.quantity, row.value])).toEqual([
      ['Amoxil 500', 'medicine', 70, '175.0000'],
      ['Aloe lotion', 'cosmetic', 30, '120.0000'],
    ]);
  });

  it('matches the balances today, by every grouping (reconciliation)', async () => {
    expect(await reconcileLedger(db)).toEqual([]);
    for (const groupBy of ['lot', 'location', 'product', 'category']) {
      expect(await valuation({ groupBy, asOf: today() })).toEqual(await valuation({ groupBy }));
    }
  });

  it('values each lot at its own cost, and sums by location or category', async () => {
    // A second Amoxil lot at a higher cost, in the dispensary: the product's lots keep their own costs.
    await receive(products.amoxil, 'AM2', 20, '3.1250', 1, locations.sellable);

    const byLot = await valuation({ groupBy: 'lot' });
    expect(byLot.rows.map((row) => [row.lot?.batchNo, row.location?.kind, row.lot?.unitCost, row.value])).toEqual([
      ['AM1', 'store', '2.5000', '175.0000'],
      ['AL1', 'sellable', '4.0000', '120.0000'],
      ['AM2', 'sellable', '3.1250', '62.5000'],
    ]);
    expect(byLot.rows[0]).toMatchObject({ product: { brandName: 'Amoxil 500' }, lots: 1, quantity: 70 });

    const byLocation = await valuation({ groupBy: 'location' });
    expect(byLocation.rows.map((row) => [row.location?.kind, row.lots, row.quantity, row.value])).toEqual([
      ['sellable', 2, 50, '182.5000'],
      ['store', 1, 70, '175.0000'],
    ]);
    expect(byLocation.rows[0]).toMatchObject({ product: null, category: null, lot: null });

    const byCategory = await valuation({ groupBy: 'category' });
    expect(byCategory.rows.map((row) => [row.category?.code, row.quantity, row.value])).toEqual([
      ['medicine', 90, '237.5000'],
      ['cosmetic', 30, '120.0000'],
    ]);
    expect(byCategory.total.value).toBe('357.5000');

    const dispensary = await valuation({ groupBy: 'lot', locationId: locations.sellable });
    expect(dispensary.rows.map((row) => row.lot?.batchNo)).toEqual(['AL1', 'AM2']);
    // Two days ago, before the second lot came in.
    const medicines = await valuation({ categoryId: categories.medicine, asOf: daysAgo(2) });
    expect(medicines.rows.map((row) => [row.product?.brandName, row.value])).toEqual([['Amoxil 500', '175.0000']]);
  });

  it('values stock up to today only, and only for those who see costs', async () => {
    const future = await as(app, auditor, 'get', '/stock-valuation').query({ asOf: addDays(today(), 1) });
    expect(future.status).toBe(400);
    expect(future.body.error.details.issues[0].path).toEqual(['query', 'asOf']);
    const unknown = await as(app, auditor, 'get', '/stock-valuation').query({ groupBy: 'supplier' });
    expect(unknown.status).toBe(400);
    expect((await as(app, cashier, 'get', '/stock-valuation')).status).toBe(403);
  });
});
