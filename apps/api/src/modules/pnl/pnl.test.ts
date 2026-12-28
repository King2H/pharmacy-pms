import { randomUUID } from 'node:crypto';
import { addDays, businessDate, Money, type ProfitAndLoss } from '@pms/shared';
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
let keeper: Signed;
let managerId: string;
let categoryId: string;
let cashMethod: string;
let expenseCategories: Record<string, string>;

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
  await addStaff(db, 'keeper', { branchIds: [branchId], roles: ['inventory_manager', 'pharmacist'] });
  keeper = await signIn(app, 'keeper');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  cashMethod = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow())
    .id;
  expenseCategories = Object.fromEntries(
    (await db.selectFrom('expense_category').select(['code', 'id']).execute()).map((c) => [c.code, c.id]),
  );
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

const sell = async (lines: { unitId: string; quantity: number }[], amount: string) => {
  const res = await as(app, cashier, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    lines,
    payments: [{ methodId: cashMethod, amount }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
};

const report = (who: Signed, query: Record<string, string> = {}) =>
  as(app, who, 'get', '/profit-and-loss').query({ from: today(), to: today(), ...query });
const documents = (who: Signed, query: Record<string, string>) =>
  as(app, who, 'get', '/profit-and-loss/documents').query({ from: today(), to: today(), ...query });

/**
 * A day of a pharmacy: three sales, one voided, a return, stock damaged and found, expired stock destroyed, and
 * expenses, one voided. Opening stock came 60 days before.
 */
const aDay = async () => {
  const product = await panadol();
  const good = await receive(product.id, 'GOOD', 100, 365, locations.sellable, '2');
  const expired = await receive(product.id, 'OLD', 20, -10, locations.quarantine, '3');
  const drawer = (await as(app, await manager(), 'post', '/cash-drawers').send({ name: 'Till' })).body.id as string;
  expect((await as(app, cashier, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' })).status).toBe(201);

  const first = await sell([{ unitId: product.strip, quantity: 2 }], '90'); // 20 tablets at cost 2
  await sell([{ unitId: product.tablet, quantity: 3 }], '15'); // 3 tablets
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

  const adjust = async (reason: string, quantity: number) => {
    const res = await as(app, keeper, 'post', '/stock-adjustments').send({
      reason,
      note: `Shelf check: ${reason}`,
      lines: [{ lotId: good, locationId: locations.sellable, productUnitId: product.tablet, quantity }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  };
  await adjust('damage', -4); // 8 lost
  await adjust('found', 1); // 2 found
  const disposed = await as(app, keeper, 'post', '/disposals').send({
    method: 'incineration',
    witnesses: [
      { name: 'Almaz Tesfaye', role: 'Pharmacist' },
      { name: 'Dawit Bekele', role: 'Authority inspector' },
    ],
    lines: [{ lotId: expired, locationId: locations.quarantine, quantity: 20 }], // 60 lost
  });
  expect(disposed.status, JSON.stringify(disposed.body)).toBe(201);

  const expense = async (body: Record<string, unknown>) => {
    const res = await as(app, accountant, 'post', '/expenses').send({
      idempotencyKey: randomUUID(),
      payee: 'Bole landlord',
      method: 'bank_transfer',
      reference: `TRX-${randomUUID().slice(0, 8)}`,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };
  await expense({ categoryId: expenseCategories.RENT, amount: '500' });
  await expense({ categoryId: expenseCategories.UTILITIES, payee: 'EEU', amount: '115', vatAmount: '15' });
  const twice = await expense({ categoryId: expenseCategories.RENT, amount: '500' });
  expect((await as(app, accountant, 'post', `/expenses/${twice}/void`).send({ reason: 'Paid twice' })).status).toBe(
    200,
  );
  return { product, first, third };
};

describe('GET /profit-and-loss', () => {
  it('reconciles to sales − lot COGS − expenses ± stock written off or found, and to the stock ledger', async () => {
    await aDay();
    const res = await report(owner_);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const pnl = res.body as ProfitAndLoss;
    expect(pnl).toMatchObject({
      from: today(),
      to: today(),
      scope: 'branch',
      branch: { id: branchId },
      costsShown: true,
      // 90 + 15 sold (the voided 45 left out), 45 returned; turnover tax: no VAT.
      revenue: {
        sales: '105.00',
        discounts: '0.00',
        returns: '45.00',
        rounding: '0.00',
        netSales: '60.00',
        outputVat: '0.00',
        netSalesExVat: '60.00',
      },
      // 23 tablets at 2, less the 10 returned to stock.
      costOfSales: '26.00',
      grossProfit: '34.00',
      grossMarginPercent: '56.7',
      stockLosses: {
        lines: [
          { line: 'damage', amount: '8.00' },
          { line: 'found', amount: '-2.00' },
          { line: 'expired_disposed', amount: '60.00' },
        ],
        total: '66.00',
      },
      // The voided expense left out; turnover tax: the utility's VAT is a cost.
      expenses: { purchaseVat: '0.00', total: '615.00' },
      netProfit: '-647.00',
    });
    expect(pnl.expenses.lines.map((line) => [line.category.code, line.amount]).sort()).toEqual([
      ['RENT', '500.00'],
      ['UTILITIES', '115.00'],
    ]);

    // The epic's "done when": net sales − lot COGS − expenses ± write-offs.
    const net = Money.of(pnl.revenue.netSalesExVat)
      .minus(Money.of(pnl.costOfSales!))
      .minus(Money.of(pnl.expenses.total))
      .minus(Money.of(pnl.stockLosses!.total));
    expect(net.toFixed(2)).toBe(pnl.netProfit);

    // The stock ledger: what left stock today at lot cost is the cost of sales and the stock lost.
    const ledger = await db
      .selectFrom('stock_movement')
      .select(['qty_delta', 'unit_cost'])
      .where('business_date', '=', today())
      .execute();
    const left = Money.sum(ledger.map((m) => Money.of(m.unit_cost).times(-m.qty_delta)));
    expect(left.toFixed(2)).toBe(Money.of(pnl.costOfSales!).plus(Money.of(pnl.stockLosses!.total)).toFixed(2));
  });

  it('takes out the VAT under the VAT regime, and leaves the lot costs to costs.view', async () => {
    await db
      .insertInto('tax_regime')
      .values({ effective_from: addDays(today(), -1), regime: 'vat', reason: 'Registered for VAT' })
      .execute();
    await aDay();
    const pnl = (await report(owner_)).body as ProfitAndLoss;
    expect(pnl.revenue.outputVat).not.toBe('0.00');
    expect(Money.of(pnl.revenue.netSales).minus(Money.of(pnl.revenue.outputVat)).toFixed(2)).toBe(
      pnl.revenue.netSalesExVat,
    );
    // Under VAT the utility's 15 VAT is recovered: not a cost.
    expect(pnl.expenses.lines.find((line) => line.category.code === 'UTILITIES')?.amount).toBe('100.00');

    const blind = (await report(accountant)).body as ProfitAndLoss;
    expect(blind).toMatchObject({
      costsShown: false,
      costOfSales: null,
      grossProfit: null,
      grossMarginPercent: null,
      stockLosses: null,
      netProfit: null,
      revenue: pnl.revenue,
      expenses: pnl.expenses,
    });
  });

  it('reads one branch or every branch, by business date, and refuses the counter', async () => {
    await aDay();
    expect((await report(owner_, { from: addDays(today(), -1), to: addDays(today(), -1) })).body).toMatchObject({
      revenue: { sales: '0.00' },
      costOfSales: '0.00',
      stockLosses: { lines: [], total: '0.00' },
      expenses: { lines: [], total: '0.00' },
      netProfit: '0.00',
    });
    const all = (await report(owner_, { scope: 'all' })).body as ProfitAndLoss;
    expect(all).toMatchObject({ scope: 'all', branch: null, netProfit: '-647.00' });
    expect((await report(cashier)).body.error.code).toBe('FORBIDDEN');
    expect((await report(owner_, { from: today(), to: addDays(today(), -1) })).status).toBe(400);
  });
});

describe('GET /profit-and-loss/documents', () => {
  it('opens each line on the documents behind it, which add up to it', async () => {
    const { first, third } = await aDay();
    const sales = await documents(owner_, { line: 'sales' });
    expect(sales.status, JSON.stringify(sales.body)).toBe(200);
    expect(sales.body).toMatchObject({ total: 2, sum: '105.00' });
    expect(sales.body.documents.map((d: { id: string }) => d.id)).toContain(first.id);
    expect(sales.body.documents.map((d: { id: string }) => d.id)).not.toContain(third.id);
    expect(sales.body.documents[0]).toMatchObject({ type: 'sale', businessDate: today(), branchCode: 'B01' });

    const cost = await documents(owner_, { line: 'cost_of_sales' });
    expect(cost.body).toMatchObject({ total: 3, sum: '26.00' });
    expect(cost.body.documents.map((d: { type: string; amount: string }) => [d.type, d.amount]).sort()).toEqual([
      ['sale', '40.00'],
      ['sale', '6.00'],
      ['sale_return', '-20.00'],
    ]);
    expect((await documents(owner_, { line: 'expired_disposed' })).body).toMatchObject({
      total: 1,
      sum: '60.00',
      documents: [{ type: 'disposal', amount: '60.00' }],
    });
    expect((await documents(owner_, { line: 'found' })).body).toMatchObject({
      documents: [{ type: 'stock_adjustment', amount: '-2.00' }],
    });
    const rent = await documents(accountant, { line: 'expenses', categoryId: expenseCategories.RENT! });
    expect(rent.body).toMatchObject({ total: 1, sum: '500.00', documents: [{ type: 'expense' }] });
    expect((await documents(accountant, { line: 'expenses' })).body).toMatchObject({ total: 2, sum: '615.00' });

    expect((await documents(accountant, { line: 'purchase_vat' })).body).toEqual({
      documents: [],
      total: 0,
      sum: '0.00',
    });

    const page = await documents(owner_, { line: 'sales', pageSize: '1', page: '2' });
    expect(page.body).toMatchObject({ total: 2, sum: '105.00' });
    expect(page.body.documents).toHaveLength(1);

    const refused = await documents(accountant, { line: 'cost_of_sales' });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toEqual({ permission: 'costs.view' });
  });
});
