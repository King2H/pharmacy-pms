import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type DayReport, type Sale } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { receiveStock, reconcileLedger } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

/**
 * Late entry of paper sales (#164, revised review CA-18 §7.2): while the server is down the counters sell on paper;
 * afterwards a supervisor enters each slip with its real time, and the day close includes them.
 */

const { app: database, owner } = openTestDatabases({ max: 8 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellable: string;
let manager: Signed;
let supervisor: Signed;
let supervisorId: string;
let cashier: Signed;
let managerId: string;
let categoryId: string;
let cashId: string;
let panadol: { id: string; tablet: string };

const DAY = 24 * 60 * 60 * 1000;
const today = () => businessDate(new Date());
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const OPENING = '00000000-0000-7000-8000-0000000000c1';

const receive = (productId: string, batchNo: string, quantity: number) =>
  withTransaction(db, (tx) =>
    receiveStock(tx, {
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
          expiry: { date: addDays(today(), 300), precision: 'day' },
          mfgDate: null,
          locationId: sellable,
          baseQuantity: quantity,
          unitCost: '2',
        },
      ],
    }),
  );

const product = async (brandName: string, productClass = 'otc') => {
  const res = await as(app, manager, 'post', '/products').send({ brandName, categoryId, productClass });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  const tablet = (await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 })).body
    .id as string;
  await as(app, manager, 'post', `/products/${id}/units/${tablet}/prices`).send({ price: '5' });
  return { id, tablet };
};

const openShift = async (who: Signed, drawerName: string) => {
  const drawerId = (await as(app, manager, 'post', '/cash-drawers').send({ name: drawerName })).body.id as string;
  const res = await as(app, who, 'post', '/shifts').send({ drawerId, openingFloat: '100' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};

/** A paper slip of `quantity` tablets of Panadol paid in cash, entered by `who`. */
const enter = (
  who: Signed,
  lateEntry: { occurredAt: string; paperSlip: string },
  quantity = 2,
  extra: Record<string, unknown> = {},
) =>
  as(app, who, 'post', '/sales/late-entries').send({
    idempotencyKey: randomUUID(),
    lines: [{ unitId: panadol.tablet, quantity }],
    payments: [{ methodId: cashId, amount: String(quantity * 5) }],
    lateEntry,
    ...extra,
  });

const dayReport = async (date: string) => {
  const res = await as(app, manager, 'get', '/day-close').query({ date });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as DayReport;
};

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellable = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['day.close', 'catalog.manage', 'prices.change', 'reports.all', 'audit.view'],
  });
  manager = await signIn(app, 'manager');
  supervisorId = await addStaff(db, 'supervisor', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'sales.late_entry'],
  });
  supervisor = await signIn(app, 'supervisor');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  cashier = await signIn(app, 'cashier');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  cashId = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;
  panadol = await product('Panadol');
  await receive(panadol.id, 'P1', 500);
});

describe('POST /sales/late-entries', () => {
  it('enters 10 paper sales with their real times, and the day close includes them (§7.2)', async () => {
    const shiftId = await openShift(supervisor, 'Till 1');
    // The server was down for most of a day: ten slips written over that time, a day and more ago.
    const slips = Array.from({ length: 10 }, (_, i) => ({
      occurredAt: ago(DAY + (10 - i) * 60_000),
      paperSlip: `P-${String(i + 1).padStart(3, '0')}`,
    }));
    const sales: Sale[] = [];
    for (const [i, slip] of slips.entries()) {
      const res = await enter(supervisor, slip, i + 1);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      sales.push(res.body as Sale);
    }

    for (const [i, sale] of sales.entries()) {
      const slip = slips[i]!;
      // Dated on the day it happened, its real time kept, entered now by the supervisor into their own shift.
      expect(sale.businessDate).toBe(businessDate(new Date(slip.occurredAt)));
      expect(new Date(sale.lateEntry!.occurredAt).toISOString()).toBe(slip.occurredAt);
      expect(sale.lateEntry!.paperSlip).toBe(slip.paperSlip);
      expect(new Date(sale.createdAt).getTime()).toBeGreaterThan(Date.now() - 60 * 60_000);
      expect(sale).toMatchObject({ shiftId, soldBy: { id: supervisorId }, total: `${(i + 1) * 5}.00` });
    }

    // The days the slips fell on: their reports count every one of them, as sales and as late entries.
    const days = [...new Set(sales.map((sale) => sale.businessDate))].sort();
    let counted = 0;
    let total = 0;
    for (const date of days) {
      const report = await dayReport(date);
      expect(report.lateEntries.count).toBe(report.sales.count);
      expect(report.lateEntries.total).toBe(report.sales.total);
      counted += report.lateEntries.count;
      total += Number(report.lateEntries.total);
    }
    expect(counted).toBe(10);
    expect(total).toBe(275);

    // The day before today closes with them (the supervisor's shift is today's, so it does not hold the close).
    const yesterday = addDays(today(), -1);
    const before = await dayReport(yesterday);
    const closed = await as(app, manager, 'post', '/day-close').send({ businessDate: yesterday });
    expect(closed.status, JSON.stringify(closed.body)).toBe(201);
    expect((closed.body as DayReport).lateEntries).toEqual(before.lateEntries);
    expect((closed.body as DayReport).sales).toEqual(before.sales);

    // Stock left once for each slip, and the ledger agrees with the balances.
    const sold = await db
      .selectFrom('stock_movement')
      .select((eb) => eb.fn.sum<string>('qty_delta').as('qty'))
      .where('doc_type', '=', 'SAL')
      .executeTakeFirstOrThrow();
    expect(Number(sold.qty)).toBe(-55);
    expect(await reconcileLedger(db)).toEqual([]);

    // The audit event of each says it is a late entry, with its slip and real time.
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'sale.completed')
      .where('entity_id', '=', sales[0]!.id)
      .executeTakeFirstOrThrow();
    expect(audit.data).toMatchObject({ lateEntry: { paperSlip: 'P-001', occurredAt: slips[0]!.occurredAt } });

    // The cash is in the supervisor's drawer (its float of 100 and the slips), as the manager who may close it sees.
    const drawer = await as(app, manager, 'get', `/shifts/${shiftId}`);
    expect(drawer.status, JSON.stringify(drawer.body)).toBe(200);
    expect(drawer.body.expectedCash).toBe('375.00');
  });

  it('dates a paper sale of a closed day on the first open day after it, still flagged', async () => {
    const yesterday = addDays(today(), -1);
    expect((await as(app, manager, 'post', '/day-close').send({ businessDate: yesterday })).status).toBe(201);
    await openShift(supervisor, 'Till 1');

    const occurredAt = ago(DAY + 60_000);
    const res = await enter(supervisor, { occurredAt, paperSlip: 'P-100' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sale = res.body as Sale;
    expect(businessDate(new Date(occurredAt)) <= yesterday).toBe(true);
    expect(sale.businessDate).toBe(today());
    expect(new Date(sale.lateEntry!.occurredAt).toISOString()).toBe(occurredAt);
    // Nothing changed in the closed day.
    expect((await dayReport(yesterday)).sales.count).toBe(0);
    expect((await dayReport(today())).lateEntries).toEqual({ count: 1, total: '10.00' });
  });

  it('refuses a time in the future or older than pos.late_entry_days, which a branch can widen', async () => {
    await openShift(supervisor, 'Till 1');
    const future = await enter(supervisor, {
      occurredAt: new Date(Date.now() + 60_000).toISOString(),
      paperSlip: 'A1',
    });
    expect(future.status).toBe(422);
    expect(future.body.error).toMatchObject({ code: 'LATE_ENTRY_TIME', details: { reason: 'future', maxDays: 7 } });

    const eightDays = ago(8 * DAY);
    const old = await enter(supervisor, { occurredAt: eightDays, paperSlip: 'A2' });
    expect(old.status).toBe(422);
    expect(old.body.error).toMatchObject({ code: 'LATE_ENTRY_TIME', details: { reason: 'too_old', maxDays: 7 } });

    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.late_entry_days', value: 10, branchId });
    const widened = await enter(supervisor, { occurredAt: eightDays, paperSlip: 'A2' });
    expect(widened.status, JSON.stringify(widened.body)).toBe(201);
    expect(widened.body.businessDate).toBe(businessDate(new Date(eightDays)));
  });

  it('enters a slip once: the same slip again, in another case or spacing, is refused; a replay is not', async () => {
    await openShift(supervisor, 'Till 1');
    const body = {
      idempotencyKey: randomUUID(),
      lines: [{ unitId: panadol.tablet, quantity: 2 }],
      payments: [{ methodId: cashId, amount: '10' }],
      lateEntry: { occurredAt: ago(60 * 60_000), paperSlip: 'b-07' },
    };
    const first = await as(app, supervisor, 'post', '/sales/late-entries').send(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);

    const replay = await as(app, supervisor, 'post', '/sales/late-entries').send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);

    const again = await enter(supervisor, { occurredAt: ago(30 * 60_000), paperSlip: ' B-07 ' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'PAPER_SLIP_ENTERED', details: { number: first.body.number } });
    const spaced = await enter(supervisor, { occurredAt: ago(30 * 60_000), paperSlip: 'B - 07' });
    expect(spaced.status).toBe(409);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('enters no prescription: a prescription line is invalid and a prescription medicine refused', async () => {
    await openShift(supervisor, 'Till 1');
    const linked = await enter(supervisor, { occurredAt: ago(60_000), paperSlip: 'R1' }, 2, {
      lines: [{ unitId: panadol.tablet, quantity: 2, prescriptionItemId: randomUUID() }],
    });
    expect(linked.status).toBe(400);
    const withRx = await enter(supervisor, { occurredAt: ago(60_000), paperSlip: 'R1' }, 2, {
      prescriptionId: randomUUID(),
    });
    expect(withRx.status).toBe(400);

    const amoxil = await product('Amoxil', 'rx');
    await receive(amoxil.id, 'A1', 50);
    const rx = await enter(supervisor, { occurredAt: ago(60_000), paperSlip: 'R1' }, 2, {
      lines: [{ unitId: amoxil.tablet, quantity: 2 }],
    });
    expect(rx.status).toBe(409);
    expect(rx.body.error).toMatchObject({ code: 'PRESCRIPTION_REQUIRED' });
  });

  it('needs sales.late_entry and an open shift of the enterer', async () => {
    await openShift(cashier, 'Till 1');
    const refused = await enter(cashier, { occurredAt: ago(60_000), paperSlip: 'C1' });
    expect(refused.status).toBe(403);

    const noShift = await enter(supervisor, { occurredAt: ago(60_000), paperSlip: 'C1' });
    expect(noShift.status).toBe(409);
    expect(noShift.body.error).toMatchObject({ code: 'SHIFT_NOT_OPEN' });
  });

  it('lists late entries in the exceptions report, charged to who entered them, with the slip', async () => {
    await openShift(supervisor, 'Till 1');
    const res = await enter(supervisor, { occurredAt: ago(60_000), paperSlip: 'E-1' }, 3);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const date = res.body.businessDate as string;

    const report = await as(app, manager, 'get', '/reports/exceptions').query({ from: date, to: date });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.totals.lateEntry).toEqual({ count: 1, amount: '15.00' });
    const documents = await as(app, manager, 'get', '/reports/exceptions/documents').query({
      from: date,
      to: date,
      kind: 'lateEntry',
      userId: supervisorId,
    });
    expect(documents.status, JSON.stringify(documents.body)).toBe(200);
    expect(documents.body.documents).toEqual([
      expect.objectContaining({ type: 'sale', id: res.body.id, number: res.body.number, note: 'E-1', amount: '15.00' }),
    ]);
  });
});
