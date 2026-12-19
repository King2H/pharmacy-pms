import { randomUUID } from 'node:crypto';
import { addDays, businessDate, Money, type Dashboard } from '@pms/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner: ownerDb } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await ownerDb.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let ownerId: string;
let owner: Signed;
let cashier: Signed;
let methods: Record<string, string>;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

beforeEach(async () => {
  await resetBusinessData(ownerDb);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  ownerId = await addStaff(db, 'owner', { branchIds: [branchId], roles: ['owner'] });
  owner = await signIn(app, 'owner');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  cashier = await signIn(app, 'cashier');
  methods = Object.fromEntries(
    (await db.selectFrom('payment_method').select(['code', 'id']).execute()).map((m) => [m.code, m.id]),
  );
});

/** Opening stock of `quantity` tablets expiring `days` from today, at 2 birr a tablet. */
const opening = (productId: string, batchNo: string, quantity: number, days: number, at: string) =>
  withTransaction(db, (tx) =>
    receiveStock(tx, {
      branchId,
      businessDate: addDays(today(), -30),
      docType: 'OPN',
      docId: OPENING,
      source: 'opening',
      movementType: 'opening',
      userId: ownerId,
      lines: [
        {
          productId,
          batchNo,
          expiry: { date: addDays(today(), days), precision: 'day' },
          mfgDate: null,
          locationId: at,
          baseQuantity: quantity,
          unitCost: '2',
        },
      ],
    }),
  );

/**
 * A day with something on every tile: Panadol below its reorder level, a lot near expiry and one expired; the
 * cashier's shift open with two cash sales (45 and 15); three supplier invoices, one overdue, one due in three days
 * and one due next month; and, once the counter works in two steps, an order waiting to be paid.
 */
const aDay = async () => {
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const productId = (
    await as(app, owner, 'post', '/products').send({ brandName: 'Panadol', categoryId, productClass: 'otc' })
  ).body.id as string;
  const unit = async (nameEn: string, factor: number, price: string) => {
    const added = await as(app, owner, 'post', `/products/${productId}/units`).send({
      nameEn,
      factor,
      isSellable: true,
    });
    await as(app, owner, 'post', `/products/${productId}/units/${added.body.id}/prices`).send({ price });
    return added.body.id as string;
  };
  const tablet = await unit('Tablet', 1, '5');
  const strip = await unit('Strip', 10, '45');
  await opening(productId, 'GOOD', 100, 365, locations.sellable);
  await opening(productId, 'NEAR', 20, 30, locations.sellable);
  await opening(productId, 'GONE', 5, -3, locations.store);
  const level = await as(app, owner, 'put', `/products/${productId}/stock-level`).send({
    minStock: 0,
    reorderLevel: 1000,
    reorderQty: null,
  });
  expect(level.status, JSON.stringify(level.body)).toBe(200);

  const till = (await as(app, owner, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id;
  expect((await as(app, cashier, 'post', '/shifts').send({ drawerId: till, openingFloat: '100' })).status).toBe(201);
  for (const [unitId, quantity, amount] of [
    [strip, 1, '45'],
    [tablet, 3, '15'],
  ] as const) {
    const sold = await as(app, cashier, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [{ unitId, quantity }],
      payments: [{ methodId: methods.CASH, amount }],
    });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
  }

  const supplierId = (await as(app, owner, 'post', '/suppliers').send({ name: 'EPI', paymentTermsDays: 30 })).body
    .id as string;
  for (const [n, invoiceDate] of [
    [1, addDays(today(), -40)],
    [2, addDays(today(), -27)],
    [3, today()],
  ] as const) {
    const created = await as(app, owner, 'post', '/goods-receipts').send({
      supplierId,
      supplierInvoiceNo: `INV-${n}`,
      invoiceDate,
      invoiceTaxAmount: '0',
      lines: [
        {
          productUnitId: strip,
          batchNo: `R${n}`,
          expiry: addDays(today(), 730),
          paidQty: 2,
          bonusQty: 0,
          unitCost: `${20 + n}`,
          locationId: locations.store,
        },
      ],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const posted = await as(app, owner, 'post', `/goods-receipts/${created.body.id}/post`).send({
      confirmWarnings: true,
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  }

  await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', value: 'two_step', branchId: null });
  const order = await as(app, cashier, 'post', '/dispensing-orders').send({
    prescriptionId: null,
    lines: [{ unitId: tablet, quantity: 2 }],
  });
  expect(order.status, JSON.stringify(order.body)).toBe(201);
};

const dashboard = async (who: Signed) => {
  const res = await as(app, who, 'get', '/dashboard');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Dashboard;
};
const get = async (who: Signed, path: string, query: Record<string, string> = {}) => {
  const res = await as(app, who, 'get', path).query(query);
  expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
  return res.body;
};

describe('GET /dashboard', () => {
  it('gives every tile to the owner, each figure equal to the report the tile opens', async () => {
    await aDay();
    const board = await dashboard(owner);
    expect(board.today).toBe(today());
    expect(board.tiles).toEqual([
      'sales',
      'takings',
      'openShifts',
      'dispensingOrders',
      'lowStock',
      'expiry',
      'countsToReview',
      'pricesToReview',
      'payablesDue',
    ]);

    const sales = await get(owner, '/reports/sales', { from: today(), to: today() });
    expect(board.sales!.today).toEqual({
      date: today(),
      netSales: sales.totals.netSales,
      saleCount: sales.totals.saleCount,
      average: '30.00',
    });
    expect(sales.totals).toMatchObject({ netSales: '60.00', saleCount: 2 });
    const lastWeek = addDays(today(), -7);
    const before = await get(owner, '/reports/sales', { from: lastWeek, to: lastWeek });
    expect(board.sales!.lastWeek).toEqual({
      date: lastWeek,
      netSales: before.totals.netSales,
      saleCount: before.totals.saleCount,
      average: null,
    });

    const day = await get(owner, '/day-close');
    expect(board.takings!.methods).toEqual(
      day.methods.map((m: { method: unknown; net: string }) => ({ method: m.method, net: m.net })),
    );
    expect(board.takings!.total).toBe('60.00');

    const shifts = await get(owner, '/shifts', { status: 'open' });
    expect(board.openShifts!.count).toBe(shifts.total);
    expect(board.openShifts!.shifts.map((s) => s.id)).toEqual(shifts.shifts.map((s: { id: string }) => s.id));
    expect(board.openShifts!.count).toBe(1);

    const payable = await get(owner, '/dispensing-orders', { payable: 'true' });
    const toVerify = await get(owner, '/dispensing-orders', { status: 'open', payable: 'false' });
    expect(board.dispensingOrders).toEqual({ toVerify: toVerify.total, toPay: payable.total });
    expect(board.dispensingOrders!.toPay).toBe(1);

    const suggestions = await get(owner, '/purchase-orders/suggestions');
    expect(board.lowStock).toEqual({ products: suggestions.length });
    expect(board.lowStock!.products).toBe(1);

    const expiry = await get(owner, '/expiry');
    const sum = (values: string[]) => Money.sum(values.map((v) => Money.of(v))).toFixed(2);
    expect(board.expiry).toEqual({
      days: Math.max(...expiry.thresholds),
      near: {
        lots: expiry.near.length,
        value: sum(expiry.totals.thresholds.map((t: { value: string }) => t.value)),
      },
      expired: { lots: expiry.totals.expired.lots, value: expiry.totals.expired.value },
    });
    expect([board.expiry!.near.lots, board.expiry!.expired]).toEqual([1, { lots: 1, value: '10.00' }]);

    const counts = await get(owner, '/stock-counts', { status: 'submitted' });
    expect(board.countsToReview).toEqual({ count: counts.total });
    const reviews = await get(owner, '/price-reviews');
    expect(board.pricesToReview).toEqual({ count: reviews.items.length });

    // Overdue: the payables report's past-due buckets; due this week: the unpaid invoices due by `through`.
    const payables = await get(owner, '/payables');
    const invoices = (await get(owner, '/supplier-invoices', { status: 'unpaid' })).invoices as {
      dueDate: string;
      open: string;
    }[];
    const through = addDays(today(), 6);
    const dueSoon = invoices.filter((i) => i.dueDate >= today() && i.dueDate <= through);
    expect(board.payablesDue).toEqual({
      through,
      overdue: {
        count: invoices.filter((i) => i.dueDate < today()).length,
        amount: Money.of(payables.totals.total).minus(Money.of(payables.totals.current)).toFixed(2),
      },
      dueThisWeek: { count: dueSoon.length, amount: sum(dueSoon.map((i) => i.open)) },
    });
    expect(board.payablesDue).toMatchObject({
      overdue: { count: 1, amount: '42.00' },
      dueThisWeek: { count: 1, amount: '44.00' },
    });
  });

  it('gives a cashier only the tiles of the pages they may open, with their own sales', async () => {
    await aDay();
    const board = await dashboard(cashier);
    expect(board.tiles).toEqual(['sales', 'openShifts', 'dispensingOrders']);
    expect(Object.keys(board).sort()).toEqual(['dispensingOrders', 'openShifts', 'sales', 'tiles', 'today']);
    const own = await get(cashier, '/reports/sales', { from: today(), to: today() });
    expect(board.sales).toMatchObject({
      ownSalesOnly: true,
      today: { netSales: own.totals.netSales, saleCount: own.totals.saleCount },
    });
    expect(board.openShifts!.count).toBe((await get(cashier, '/shifts', { status: 'open' })).total);
  });

  it('shows no value of expiring stock without costs.view, and nothing to a user with no such page', async () => {
    await addStaff(db, 'storekeeper', { branchIds: [branchId], permissions: ['reports.stock'] });
    const board = await dashboard(await signIn(app, 'storekeeper'));
    expect(board.tiles).toEqual(['expiry', 'countsToReview']);
    expect(board.expiry).toMatchObject({ near: { value: null }, expired: { value: null } });

    await addStaff(db, 'clerk', { branchIds: [branchId], permissions: ['patients.view'] });
    expect(await dashboard(await signIn(app, 'clerk'))).toEqual({ today: today(), tiles: [] });
    expect((await request(app).get('/api/v1/dashboard')).status).toBe(401);
  });
});
