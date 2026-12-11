import { addDays, businessDate, type Alert } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { postMovements, receiveStock, reconcileLedger } from './ledger.service.js';
import { checkLowStock } from './lowStock.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const OPENING = '00000000-0000-7000-8000-0000000000c1';
const DAY = 24 * 60 * 60 * 1000;
let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let buyer: Signed;
let products: Record<'amoxil' | 'panadol' | 'unlevelled', string>;

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  await addStaff(db, 'buyer', {
    branchIds: [branchId],
    permissions: ['purchasing.manage', 'catalog.manage', 'reports.stock', 'costs.view', 'batches.block'],
  });
  buyer = await signIn(app, 'buyer');
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string, reorderLevel: number) => {
    const id = (await as(app, buyer, 'post', '/products').send({ brandName, categoryId, productClass: 'otc' })).body
      .id as string;
    await as(app, buyer, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 });
    await as(app, buyer, 'post', `/products/${id}/units`).send({ nameEn: 'Box', factor: 10 });
    if (reorderLevel > 0) {
      await as(app, buyer, 'put', `/products/${id}/stock-level`).send({ minStock: 0, reorderLevel, reorderQty: null });
    }
    return id;
  };
  products = {
    amoxil: await product('Amoxil 500', 20),
    panadol: await product('Panadol', 10),
    unlevelled: await product('Vitamin C', 0),
  };
});

let batch = 0;
/** A lot of `quantity` base units at `at`, expiring `days` from today. */
async function receive(productId: string, quantity: number, at: string, days = 300) {
  batch += 1;
  const [lotId] = await withTransaction(db, (tx) =>
    receiveStock(tx, {
      branchId,
      businessDate: today(),
      docType: 'OPN',
      docId: OPENING,
      source: 'opening',
      movementType: 'opening',
      userId: null,
      lines: [
        {
          productId,
          batchNo: `B${batch}`,
          expiry: { date: addDays(today(), days), precision: 'day' },
          mfgDate: null,
          locationId: at,
          baseQuantity: quantity,
          unitCost: '1.2500',
        },
      ],
    }),
  );
  return lotId as string;
}

/** Takes stock out of a lot, as a sale will. */
const take = (lotId: string, quantity: number) =>
  withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        {
          branchId,
          lotId,
          locationId: locations.sellable,
          qtyDelta: -quantity,
          movementType: 'sale',
          unitCost: '1.2500',
          docType: 'SAL',
          docId: OPENING,
          docLineId: null,
          businessDate: today(),
        },
      ],
      null,
    ),
  );

const lowStockAlerts = async () =>
  ((await as(app, buyer, 'get', '/alerts?status=all')).body.alerts as Alert[]).filter(
    (alert) => alert.data.kind === 'low_stock',
  );

describe('low stock (FR-INV-6)', () => {
  it('counts only usable stock, the same way for the reorder suggestions and the alert', async () => {
    await receive(products.amoxil, 10, locations.sellable);
    await receive(products.amoxil, 5, locations.store);
    await receive(products.amoxil, 50, locations.sellable, -2); // expired
    await receive(products.amoxil, 100, locations.quarantine);
    const blocked = await receive(products.amoxil, 30, locations.sellable);
    const batchId = (await db.selectFrom('lot').select('batch_id').where('id', '=', blocked).executeTakeFirstOrThrow())
      .batch_id;
    await as(app, buyer, 'post', `/batches/${batchId}/block`).send({ reason: 'Damaged' });
    await receive(products.panadol, 40, locations.sellable);
    await receive(products.unlevelled, 1, locations.sellable);

    const suggestions = (await as(app, buyer, 'get', '/purchase-orders/suggestions')).body as {
      productId: string;
      onHand: number;
    }[];
    expect(suggestions.map((s) => [s.productId, s.onHand])).toEqual([[products.amoxil, 15]]);

    const [run] = await checkLowStock(db);
    expect(run).toMatchObject({ branchId, products: 1, newlyLow: 1 });
    const [alert] = await lowStockAlerts();
    expect(alert).toMatchObject({ severity: 'warning', data: { kind: 'low_stock', products: 1, newlyLow: 1 } });
    expect(await checkLowStock(db)).toEqual([]); // once a business date
  });

  it('alerts only for products that fell low since the last check, and again after they recover', async () => {
    const panadol = await receive(products.panadol, 40, locations.sellable);
    const amoxil = await receive(products.amoxil, 5, locations.sellable);
    expect((await checkLowStock(db))[0]).toMatchObject({ products: 1, newlyLow: 1 });

    const check = async (days: number) => (await checkLowStock(db, new Date(Date.now() + days * DAY)))[0];
    expect(await check(1)).toMatchObject({ products: 1, newlyLow: 0 }); // still low: no new alert
    expect(await lowStockAlerts()).toHaveLength(1);

    await take(panadol, 35);
    expect(await check(2)).toMatchObject({ products: 2, newlyLow: 1 });

    const delivered = await receive(products.amoxil, 100, locations.sellable);
    expect(await check(3)).toMatchObject({ products: 1, newlyLow: 0 });
    await take(delivered, 100);
    await take(amoxil, 5);
    expect(await check(4)).toMatchObject({ products: 2, newlyLow: 1 }); // low again after it recovered
    expect((await lowStockAlerts()).map((alert) => alert.data)).toEqual([
      { kind: 'low_stock', products: 2, newlyLow: 1 },
      { kind: 'low_stock', products: 2, newlyLow: 1 },
      { kind: 'low_stock', products: 1, newlyLow: 1 },
    ]);
  });

  it('values stock as the ledger does: the valuation total is every movement at its lot cost', async () => {
    const lot = await receive(products.amoxil, 40, locations.sellable);
    await receive(products.panadol, 12, locations.store);
    await take(lot, 15);
    const valuation = (await as(app, buyer, 'get', '/stock-valuation')).body as {
      total: { quantity: number; value: string };
    };
    const ledger = await sql<{ quantity: number; value: string }>`
      SELECT sum(qty_delta)::int AS quantity, sum(qty_delta * unit_cost)::numeric(18, 4)::text AS value
      FROM stock_movement WHERE branch_id = ${branchId}`.execute(db);
    expect(valuation.total).toMatchObject(ledger.rows[0] as object);
    expect(valuation.total).toMatchObject({ quantity: 37, value: '46.2500' });
    expect(await reconcileLedger(db)).toEqual([]);
  });
});
