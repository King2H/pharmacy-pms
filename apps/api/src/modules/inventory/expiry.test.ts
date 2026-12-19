import { addDays, businessDate, type AlertListResponse, type ExpiryReportResponse } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { quarantineExpiredStock } from './expiry.service.js';
import { receiveStock, reconcileLedger } from './ledger.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const DAY = 24 * 60 * 60 * 1000;
let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let pharmacist: Signed;
let manager: Signed;
let auditor: Signed;
let cashier: Signed;
let managerId: string;
let productId: string;
let mark: string;

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'] });
  pharmacist = await signIn(app, 'pharmacist');
  managerId = await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  const medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, manager, 'post', '/products').send({
      brandName: 'Amoxil 500',
      categoryId: medicineId,
      productClass: 'rx',
    })
  ).body.id as string;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** A new lot of `quantity` base units of a batch expiring `days` from today, at 2.50 each. */
const receive = async (quantity: number, days: number, batchNo: string, locationId = locations.store) =>
  (
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'OPN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'opening',
        movementType: 'opening',
        userId: managerId,
        lines: [
          {
            productId,
            batchNo,
            expiry: { date: addDays(today(), days), precision: 'day' },
            mfgDate: null,
            locationId,
            baseQuantity: quantity,
            unitCost: '2.5000',
          },
        ],
      }),
    )
  )[0] as string;

const balances = async (lotId: string) =>
  Object.fromEntries(
    (
      await db.selectFrom('stock_balance').select(['location_id', 'qty_on_hand']).where('lot_id', '=', lotId).execute()
    ).map((row) => [row.location_id, row.qty_on_hand]),
  );

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data', 'user_id'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('daily expiry run', () => {
  it('moves expired stock to Quarantine once a day, numbered, with an alert and an audit event', async () => {
    const atCounter = await receive(40, -1, 'EXP1', locations.sellable);
    const inStore = await receive(60, -30, 'EXP2', locations.store);
    const alreadyHeld = await receive(5, -10, 'EXP3', locations.quarantine);
    const good = await receive(100, 400, 'GOOD1', locations.sellable);

    const [run] = await quarantineExpiredStock(db);
    expect(run).toEqual({
      branchId,
      businessDate: today(),
      number: `${setupRequest().branch.code}-EXQ-${today().slice(0, 4)}-000001`,
      lots: 2,
      baseUnits: 100,
    });
    expect(await balances(atCounter)).toEqual({ [locations.sellable]: 0, [locations.quarantine]: 40 });
    expect(await balances(inStore)).toEqual({ [locations.store]: 0, [locations.quarantine]: 60 });
    expect(await balances(alreadyHeld)).toEqual({ [locations.quarantine]: 5 });
    expect(await balances(good)).toEqual({ [locations.sellable]: 100 });
    expect(await reconcileLedger(db)).toEqual([]);

    const [event] = await auditOf('expiry.quarantined');
    expect(event).toMatchObject({
      user_id: null,
      data: { number: run?.number, lots: 2, baseUnits: 100, value: '250.00' },
    });

    // The batch trace names the run that moved it.
    const batchId = (
      await db.selectFrom('lot').select('batch_id').where('id', '=', atCounter).executeTakeFirstOrThrow()
    ).batch_id;
    const trace = await as(app, pharmacist, 'get', `/batches/${batchId}`);
    expect(trace.body.movements.map((m: { document: { type: string; number: string } }) => m.document)).toContainEqual(
      expect.objectContaining({ type: 'EXQ', number: run?.number }),
    );

    const alerts = (await as(app, pharmacist, 'get', '/alerts')).body as AlertListResponse;
    expect(alerts.open).toBe(1);
    expect(alerts.alerts[0]).toMatchObject({
      severity: 'warning',
      businessDate: today(),
      acknowledgedAt: null,
      data: { kind: 'expired_quarantined', number: run?.number, lots: 2, quantity: 100 },
    });

    // Started again the same day (another restart, the next tick): nothing more happens.
    expect(await quarantineExpiredStock(db)).toEqual([]);
    expect(await auditOf('expiry.quarantined')).toHaveLength(1);
  });

  it('records a day with nothing expired without a number, and catches up a missed day', async () => {
    const [quiet] = await quarantineExpiredStock(db);
    expect(quiet).toMatchObject({ number: null, lots: 0 });
    expect((await as(app, pharmacist, 'get', '/alerts')).body.open).toBe(0);

    // The lot expires tomorrow; the server is off for two days and runs again on the third.
    const lot = await receive(12, 1, 'SOON1', locations.sellable);
    const [later] = await quarantineExpiredStock(db, new Date(Date.now() + 3 * DAY));
    expect(later).toMatchObject({ businessDate: addDays(today(), 3), lots: 1, baseUnits: 12 });
    expect(later?.number).toMatch(/-EXQ-\d{4}-000001$/);
    expect(await balances(lot)).toEqual({ [locations.sellable]: 0, [locations.quarantine]: 12 });
  });

  it('raises a near-expiry alert for lots that came within the shortest threshold since the last run', async () => {
    await receive(10, 20, 'NEAR1');
    await receive(10, 30, 'NEAR2');
    await receive(10, 31, 'LATER1');
    await receive(10, 60, 'MIDDLE1');
    const blocked = await receive(10, 25, 'HELD1');
    const batchId = (await db.selectFrom('lot').select('batch_id').where('id', '=', blocked).executeTakeFirstOrThrow())
      .batch_id;
    await as(app, pharmacist, 'post', `/batches/${batchId}/block`).send({ reason: 'Damaged' }).expect(200);

    await quarantineExpiredStock(db);
    let alerts = (await as(app, pharmacist, 'get', '/alerts')).body as AlertListResponse;
    // Only stock that can still be sold counts: the blocked batch is a quarantine decision already.
    expect(alerts.alerts.map((alert) => alert.data)).toEqual([
      { kind: 'near_expiry', days: 30, lots: 2, quantity: 20 },
    ]);

    // The next day one more lot (31 days away) comes within 30 days; the others were already announced.
    await quarantineExpiredStock(db, new Date(Date.now() + DAY));
    alerts = (await as(app, pharmacist, 'get', '/alerts')).body as AlertListResponse;
    expect(alerts.alerts.map((alert) => alert.data)).toEqual([
      { kind: 'near_expiry', days: 30, lots: 1, quantity: 10 },
      { kind: 'near_expiry', days: 30, lots: 2, quantity: 20 },
    ]);
  });
});

describe('near-expiry list and expiry calendar', () => {
  it('lists stock by threshold with what to do, worth at cost only with costs.view', async () => {
    await receive(10, 20, 'NEAR1', locations.sellable);
    await receive(20, 60, 'MIDDLE1');
    await receive(30, 150, 'FAR1');
    await receive(40, 400, 'SAFE1');
    await receive(5, -2, 'GONE1', locations.sellable);

    const report = (await as(app, manager, 'get', '/expiry').expect(200)).body as ExpiryReportResponse;
    expect(report.today).toBe(today());
    expect(report.thresholds).toEqual([180, 90, 30]);
    expect(
      report.near.map((line) => [line.batchNo, line.daysLeft, line.threshold, line.actions, line.quantity, line.value]),
    ).toEqual([
      ['NEAR1', 20, 30, ['return'], 10, '25.00'],
      ['MIDDLE1', 60, 90, ['promote'], 20, '50.00'],
      ['FAR1', 150, 180, ['promote'], 30, '75.00'],
    ]);
    expect(report.expired.map((line) => [line.batchNo, line.daysLeft, line.threshold, line.actions])).toEqual([
      ['GONE1', -2, null, []],
    ]);
    expect(report.totals).toEqual({
      thresholds: [
        { days: 180, lots: 1, quantity: 30, value: '75.00' },
        { days: 90, lots: 1, quantity: 20, value: '50.00' },
        { days: 30, lots: 1, quantity: 10, value: '25.00' },
      ],
      expired: { lots: 1, quantity: 5, value: '12.50' },
    });

    // Cross-check (#140): each line's quantity is what the ledger holds of the batch at its location.
    for (const line of [...report.near, ...report.expired]) {
      const held = await db
        .selectFrom('stock_movement as m')
        .innerJoin('lot', 'lot.id', 'm.lot_id')
        .select((eb) => eb.fn.sum<string>('m.qty_delta').as('quantity'))
        .where('lot.batch_id', '=', line.batchId)
        .where('m.location_id', '=', line.location.id)
        .executeTakeFirstOrThrow();
      expect(Number(held.quantity), line.batchNo).toBe(line.quantity);
    }

    // A pharmacist sees the same stock but not what it cost.
    const pharmacistView = (await as(app, pharmacist, 'get', '/expiry').expect(200)).body as ExpiryReportResponse;
    expect(pharmacistView.near.map((line) => line.value)).toEqual([null, null, null]);
    expect(pharmacistView.totals.expired.value).toBeNull();
    await as(app, auditor, 'get', '/expiry').expect(200);
    await as(app, cashier, 'get', '/expiry').expect(403);
  });

  it('groups stock by month of expiry and lists one month on request', async () => {
    const soon = addDays(today(), 40);
    await receive(10, 40, 'MONTH1');
    await receive(15, 400, 'LATER1');
    await receive(7, 40, 'QUAR1', locations.quarantine);

    const calendar = (await as(app, manager, 'get', '/expiry/calendar?months=3').expect(200)).body;
    expect(calendar.months).toHaveLength(3);
    expect(calendar.months[0].month).toBe(today().slice(0, 7));
    // Quarantined stock is already out of the sellable picture.
    const month = calendar.months.find((m: { month: string }) => m.month === soon.slice(0, 7));
    expect(month).toEqual({ month: soon.slice(0, 7), lots: 1, quantity: 10, value: '25.00' });
    expect(calendar.later).toEqual({ lots: 1, quantity: 15, value: '37.50' });

    const detail = (await as(app, pharmacist, 'get', `/expiry?month=${soon.slice(0, 7)}`).expect(200))
      .body as ExpiryReportResponse;
    expect(detail.month).toBe(soon.slice(0, 7));
    expect(detail.near.map((line) => line.batchNo)).toEqual(['MONTH1']);
    expect(detail.expired).toEqual([]);
    await as(app, pharmacist, 'get', '/expiry?month=2027-13').expect(400);

    // A period in either calendar is sent as its first and last day (#140); the expired list is then not given.
    const period = (await as(app, pharmacist, 'get', `/expiry?from=${addDays(today(), -5)}&to=${soon}`).expect(200))
      .body as ExpiryReportResponse;
    expect(period.period).toEqual({ from: addDays(today(), -5), to: soon });
    expect(period.near.map((line) => line.batchNo)).toEqual(['MONTH1']);
    expect(period.expired).toEqual([]);
    await as(app, pharmacist, 'get', `/expiry?from=${today()}`).expect(400);
    await as(app, pharmacist, 'get', `/expiry?from=${soon}&to=${today()}`).expect(400);
    await as(app, cashier, 'get', '/expiry/calendar').expect(403);
  });
});

describe('alerts', () => {
  it('are acknowledged once by those who act on stock, and read by those who report on it', async () => {
    await receive(4, -1, 'GONE1', locations.sellable);
    await quarantineExpiredStock(db);
    const [alert] = ((await as(app, auditor, 'get', '/alerts').expect(200)).body as AlertListResponse).alerts;
    await as(app, cashier, 'get', '/alerts').expect(403);
    await as(app, auditor, 'post', `/alerts/${alert?.id}/acknowledge`).expect(403);

    const done = await as(app, pharmacist, 'post', `/alerts/${alert?.id}/acknowledge`).expect(200);
    expect(done.body).toMatchObject({ id: alert?.id, acknowledgedBy: 'pharmacist Bekele' });
    expect(done.body.acknowledgedAt).not.toBeNull();
    // Again: nothing changes, and only the first is in the audit trail.
    const again = await as(app, manager, 'post', `/alerts/${alert?.id}/acknowledge`).expect(200);
    expect(again.body.acknowledgedBy).toBe('pharmacist Bekele');
    expect(await auditOf('alert.acknowledged')).toHaveLength(1);

    const open = (await as(app, pharmacist, 'get', '/alerts').expect(200)).body as AlertListResponse;
    expect(open).toEqual({ alerts: [], open: 0 });
    const all = (await as(app, pharmacist, 'get', '/alerts?status=all').expect(200)).body as AlertListResponse;
    expect(all.alerts).toHaveLength(1);
    await as(app, pharmacist, 'post', '/alerts/00000000-0000-7000-8000-000000000009/acknowledge').expect(404);
  });
});
