import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type DayReport, type ProfitAndLoss, type SalesReport } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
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
let accountant: Signed;
let cashier: Signed;
let seller2: Signed;
let managerId: string;
let categoryId: string;
let cashMethod: string;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

/** A lot of `quantity` tablets expiring `days` from today, at `cost` a tablet, received 60 days ago. */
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
  await addStaff(db, 'accountant', { branchIds: [branchId], permissions: ['finance.manage'] });
  accountant = await signIn(app, 'accountant');
  await addStaff(db, 'cashier', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'pos.void', 'pos.return', 'shift.own', 'rx.dispense'],
    qualification: 'pharmacist',
  });
  cashier = await signIn(app, 'cashier');
  await addStaff(db, 'seller2', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  seller2 = await signIn(app, 'seller2');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  cashMethod = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow())
    .id;
});

const manager = () => signIn(app, 'manager');

/** Panadol: tablet 5 birr, strip of 10 at 45. */
const panadol = async () => {
  const who = await manager();
  const res = await as(app, who, 'post', '/products').send({ brandName: 'Panadol', categoryId, productClass: 'otc' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  const unit = async (nameEn: string, factor: number, price: string) => {
    const added = await as(app, who, 'post', `/products/${id}/units`).send({ nameEn, factor, isSellable: true });
    await as(app, who, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price });
    return added.body.id as string;
  };
  return { id, tablet: await unit('Tablet', 1, '5'), strip: await unit('Strip', 10, '45') };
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

const salesReport = (who: Signed, query: Record<string, string> = {}) =>
  as(app, who, 'get', '/reports/sales').query({ from: today(), to: today(), ...query });
const rowDocuments = (who: Signed, query: Record<string, string>) =>
  as(app, who, 'get', '/reports/sales/documents').query({ from: today(), to: today(), ...query });

/**
 * A day at the counter: the cashier sells two strips, three tablets and a strip that is voided, and takes one strip
 * of the first sale back; a second seller sells a strip from their own shift.
 */
const aDay = async () => {
  const product = await panadol();
  await receive(product.id, 'GOOD', 100, 365, locations.sellable, '2');
  const drawer = async (name: string) =>
    (await as(app, await manager(), 'post', '/cash-drawers').send({ name })).body.id as string;
  const till = await drawer('Till 1');
  const till2 = await drawer('Till 2');
  expect((await as(app, cashier, 'post', '/shifts').send({ drawerId: till, openingFloat: '100' })).status).toBe(201);
  expect((await as(app, seller2, 'post', '/shifts').send({ drawerId: till2, openingFloat: '50' })).status).toBe(201);

  const first = await sell([{ unitId: product.strip, quantity: 2 }], '90');
  await sell([{ unitId: product.tablet, quantity: 3 }], '15');
  const third = await sell([{ unitId: product.strip, quantity: 1 }], '45');
  const voided = await as(app, cashier, 'post', `/sales/${third.id}/void`).send({ reason: 'Rang up twice' });
  expect(voided.status, JSON.stringify(voided.body)).toBe(200);
  const returned = await as(app, cashier, 'post', '/sale-returns').send({
    idempotencyKey: randomUUID(),
    saleId: first.id,
    reason: 'Customer changed their mind',
    refund: { methodId: cashMethod },
    lines: [{ lineNo: 1, quantity: 1, restock: true }],
  });
  expect(returned.status, JSON.stringify(returned.body)).toBe(201);
  const fourth = await sell([{ unitId: product.strip, quantity: 1 }], '45', seller2);
  return { product, first, fourth };
};

describe('GET /reports/sales', () => {
  it('groups the day by seller, and agrees with the P&L net sales and the day close takings', async () => {
    await aDay();
    const res = await salesReport(owner_, { groupBy: 'seller' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = res.body as SalesReport;
    expect(report).toMatchObject({ scope: 'branch', groupBy: 'seller', ownSalesOnly: false, branch: { id: branchId } });
    expect(report.rows).toEqual([
      expect.objectContaining({
        label: 'cashier Bekele',
        detail: 'cashier',
        sales: '105.00',
        returns: '45.00',
        netSales: '60.00',
        saleCount: 2,
        returnCount: 1,
      }),
      expect.objectContaining({
        label: 'seller2 Bekele',
        sales: '45.00',
        returns: '0.00',
        netSales: '45.00',
        saleCount: 1,
      }),
    ]);
    expect(report.totals).toMatchObject({ sales: '150.00', returns: '45.00', netSales: '105.00', saleCount: 3 });
    expect(report.voided).toEqual({ count: 1, amount: '45.00' });
    expect(report.methods).toEqual([
      expect.objectContaining({
        method: expect.objectContaining({ code: 'CASH' }),
        taken: '195.00',
        voided: '45.00',
        refunded: '45.00',
        net: '105.00',
      }),
    ]);
    expect(report.customerPayments).toBe('0.00');

    const pnl = (await as(app, owner_, 'get', '/profit-and-loss').query({ from: today(), to: today() }))
      .body as ProfitAndLoss;
    expect(report.totals.netSales).toBe(pnl.revenue.netSales);
    expect(report.totals.discounts).toBe(pnl.revenue.discounts);

    const day = (await as(app, owner_, 'get', '/day-close').query({ date: today() })).body as DayReport;
    const cash = day.methods.find((m) => m.method.code === 'CASH')!;
    expect(report.methods[0]!.taken).toBe(cash.taken);
    expect(Number(report.methods[0]!.voided) + Number(report.methods[0]!.refunded)).toBe(Number(cash.refunded));
  });

  it('gives the same totals whatever the grouping', async () => {
    const { product } = await aDay();
    for (const groupBy of ['day', 'shift', 'product', 'category'] as const) {
      const report = (await salesReport(owner_, { groupBy })).body as SalesReport;
      const net = report.rows.reduce((sum, row) => sum + Number(row.netSales), 0);
      expect(net.toFixed(2), groupBy).toBe('105.00');
      expect(report.totals.netSales, groupBy).toBe('105.00');
    }
    const byProduct = (await salesReport(owner_, { groupBy: 'product' })).body as SalesReport;
    expect(byProduct.rows).toEqual([
      expect.objectContaining({ key: product.id, label: 'Panadol', saleCount: 3, returnCount: 1 }),
    ]);
    const byCategory = (await salesReport(owner_, { groupBy: 'category' })).body as SalesReport;
    expect(byCategory.rows).toEqual([expect.objectContaining({ key: categoryId, detail: 'medicine' })]);
    const byShift = (await salesReport(owner_, { groupBy: 'shift' })).body as SalesReport;
    expect(byShift.rows.map((r) => [r.detail, r.netSales])).toEqual([
      ['cashier Bekele', '60.00'],
      ['seller2 Bekele', '45.00'],
    ]);
    const byDay = (await salesReport(owner_, { groupBy: 'day', scope: 'all' })).body as SalesReport;
    expect(byDay).toMatchObject({ scope: 'all', branch: null, rows: [{ key: today(), netSales: '105.00' }] });
  });

  it('shows a seller only their own sales, in their branch', async () => {
    await aDay();
    const res = await salesReport(seller2, { groupBy: 'seller', scope: 'all' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = res.body as SalesReport;
    expect(report).toMatchObject({ ownSalesOnly: true, scope: 'branch', totals: { netSales: '45.00' } });
    expect(report.rows.map((r) => r.label)).toEqual(['seller2 Bekele']);
    expect(report.voided.count).toBe(0);
    expect(report.methods.map((m) => m.net)).toEqual(['45.00']);
  });

  it('is closed to those who neither read reports nor sell, and checks the period', async () => {
    await addStaff(db, 'storeman', { branchIds: [branchId], roles: ['inventory_manager'] });
    expect((await salesReport(await signIn(app, 'storeman'))).status).toBe(403);
    expect((await salesReport(accountant)).status).toBe(200);
    expect((await salesReport(owner_, { from: today(), to: addDays(today(), -1) })).status).toBe(400);
    expect((await salesReport(owner_, { groupBy: 'payment_method' })).status).toBe(400);
  });
});

describe('GET /reports/sales/documents', () => {
  it('opens a row on its sales and returns, which add up to it', async () => {
    const { first, fourth } = await aDay();
    const report = (await salesReport(owner_, { groupBy: 'seller' })).body as SalesReport;
    const cashierRow = report.rows[0]!;
    const res = await rowDocuments(owner_, { groupBy: 'seller', key: cashierRow.key });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.sum).toBe(cashierRow.netSales);
    expect(res.body.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'sale', id: first.id, amount: '90.00', seller: 'cashier Bekele' }),
        expect.objectContaining({ type: 'sale_return', amount: '-45.00' }),
      ]),
    );
    const paged = await rowDocuments(owner_, { groupBy: 'seller', key: cashierRow.key, pageSize: '2', page: '2' });
    expect(paged.body.documents).toHaveLength(1);
    expect(paged.body.sum).toBe('60.00');

    const own = await rowDocuments(seller2, { groupBy: 'seller', key: cashierRow.key });
    expect(own.body).toMatchObject({ total: 0, sum: '0.00' });
    const mine = await rowDocuments(seller2, { groupBy: 'day', key: today() });
    expect(mine.body.documents).toEqual([expect.objectContaining({ id: fourth.id, amount: '45.00' })]);
  });
});
