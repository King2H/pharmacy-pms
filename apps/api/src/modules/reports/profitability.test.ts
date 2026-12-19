import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type ProfitAndLoss, type Profitability } from '@pms/shared';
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

const profitability = (who: Signed, query: Record<string, string> = {}) =>
  as(app, who, 'get', '/reports/profitability').query({ from: today(), to: today(), ...query });
const rowDocuments = (who: Signed, query: Record<string, string>) =>
  as(app, who, 'get', '/reports/profitability/documents').query({ from: today(), to: today(), ...query });

/**
 * A day at the counter: Panadol (cost 2 a tablet) sells two strips and three tablets, a strip that is voided, and one
 * strip comes back to stock; Cheap (cost 3 a tablet) sells two tablets at 1 each, below cost.
 */
const aDay = async () => {
  const panadol = await product('Panadol', '5', '45');
  const cheap = await product('Cheap', '1', '10');
  await receive(panadol.id, 'GOOD', 100, 365, locations.sellable, '2');
  await receive(cheap.id, 'C1', 50, 365, locations.sellable, '3');
  const till = (await as(app, await manager(), 'post', '/cash-drawers').send({ name: 'Till' })).body.id as string;
  expect((await as(app, cashier, 'post', '/shifts').send({ drawerId: till, openingFloat: '100' })).status).toBe(201);

  const first = await sell([{ unitId: panadol.strip, quantity: 2 }], '90');
  await sell([{ unitId: panadol.tablet, quantity: 3 }], '15');
  const third = await sell([{ unitId: panadol.strip, quantity: 1 }], '45');
  expect((await as(app, cashier, 'post', `/sales/${third.id}/void`).send({ reason: 'Rang up twice' })).status).toBe(
    200,
  );
  const returned = await as(app, cashier, 'post', '/sale-returns').send({
    idempotencyKey: randomUUID(),
    saleId: first.id,
    reason: 'Customer changed their mind',
    refund: { methodId: cashMethod },
    lines: [{ lineNo: 1, quantity: 1, restock: true }],
  });
  expect(returned.status, JSON.stringify(returned.body)).toBe(201);
  const below = await sell([{ unitId: cheap.tablet, quantity: 2 }], '2');
  return { panadol, cheap, first, below };
};

describe('GET /reports/profitability', () => {
  it('gives gross margin by product at lot cost, lowest first, and agrees with the P&L', async () => {
    const { panadol, cheap } = await aDay();
    const res = await profitability(owner_);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = res.body as Profitability;
    expect(report).toMatchObject({ groupBy: 'product', scope: 'branch', branch: { id: branchId } });
    expect(report.rows).toEqual([
      expect.objectContaining({
        key: cheap.id,
        label: 'Cheap',
        netSales: '2.00',
        costOfSales: '6.00',
        grossProfit: '-4.00',
        marginPercent: '-200.0',
      }),
      expect.objectContaining({
        key: panadol.id,
        label: 'Panadol',
        netSales: '60.00',
        costOfSales: '26.00',
        grossProfit: '34.00',
        marginPercent: '56.7',
      }),
    ]);
    expect(report.totals).toEqual({
      netSales: '62.00',
      costOfSales: '32.00',
      grossProfit: '30.00',
      marginPercent: '48.4',
      rounding: '0.00',
    });

    const pnl = (await as(app, owner_, 'get', '/profit-and-loss').query({ from: today(), to: today() }))
      .body as ProfitAndLoss;
    expect(report.totals.netSales).toBe(pnl.revenue.netSalesExVat);
    expect(report.totals.costOfSales).toBe(pnl.costOfSales);
    expect(report.totals.grossProfit).toBe(pnl.grossProfit);
  });

  it('gives the same totals by category, by day and for all branches', async () => {
    await aDay();
    for (const groupBy of ['category', 'day'] as const) {
      const report = (await profitability(owner_, { groupBy, scope: 'all' })).body as Profitability;
      expect(report.rows, groupBy).toHaveLength(1);
      expect(report.rows[0], groupBy).toMatchObject({ netSales: '62.00', costOfSales: '32.00', grossProfit: '30.00' });
      expect(report).toMatchObject({ scope: 'all', branch: null, totals: { grossProfit: '30.00' } });
    }
    const byCategory = (await profitability(owner_, { groupBy: 'category' })).body as Profitability;
    expect(byCategory.rows[0]).toMatchObject({ key: categoryId, detail: 'medicine' });
  });

  it('needs costs.view, and checks the period', async () => {
    expect((await profitability(accountant)).status).toBe(403);
    expect((await profitability(cashier)).status).toBe(403);
    expect((await profitability(owner_, { from: today(), to: addDays(today(), -1) })).status).toBe(400);
  });
});

describe('GET /reports/profitability/documents', () => {
  it('opens a row on its sales and returns, with what each earned and cost', async () => {
    const { panadol, first } = await aDay();
    const res = await rowDocuments(owner_, { groupBy: 'product', key: panadol.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ total: 3, netSales: '60.00', costOfSales: '26.00', grossProfit: '34.00' });
    expect(res.body.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'sale', id: first.id, netSales: '90.00', costOfSales: '40.00' }),
        expect.objectContaining({ type: 'sale_return', netSales: '-45.00', costOfSales: '-20.00' }),
      ]),
    );
    const paged = await rowDocuments(owner_, { groupBy: 'product', key: panadol.id, pageSize: '1', page: '3' });
    expect(paged.body.documents).toHaveLength(1);
    expect((await rowDocuments(accountant, { groupBy: 'product', key: panadol.id })).status).toBe(403);
  });
});
