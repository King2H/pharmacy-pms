import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type ExceptionDocuments, type ExceptionsReport } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let managerId: string;
let auditor: Signed;
let almaz: Signed;
let kebede: Signed;
let tsion: Signed;
let categoryId: string;
let methods: Record<string, string>;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';
const approval = (username: string, reason: string) => ({ username, pin: STAFF_PIN, reason });

/** A lot of `quantity` tablets expiring `days` from today, at `cost` a tablet. */
const receive = (productId: string, batchNo: string, quantity: number, days: number, at: string, cost: string) =>
  withTransaction(
    db,
    async (tx) =>
      (
        await receiveStock(tx, {
          branchId,
          businessDate: addDays(today(), -30),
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
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['audit.view'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'almaz', {
    branchIds: [branchId],
    permissions: [
      'pos.sell',
      'pos.discount',
      'pos.void',
      'pos.return',
      'shift.own',
      'inventory.fefo_override',
      'rx.dispense',
    ],
    discountLimitPercent: '10',
    qualification: 'pharmacist',
  });
  almaz = await signIn(app, 'almaz');
  await addStaff(db, 'kebede', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  kebede = await signIn(app, 'kebede');
  // Seeded limit: a pharmacist adjusts up to 1000 birr without approval.
  await addStaff(db, 'tsion', { branchIds: [branchId], roles: ['pharmacist'] });
  tsion = await signIn(app, 'tsion');
  await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'], pin: true });
  await addStaff(db, 'senior', {
    branchIds: [branchId],
    permissions: ['pos.discount'],
    discountLimitPercent: '20',
    pin: true,
  });
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  methods = Object.fromEntries(
    (await db.selectFrom('payment_method').select(['code', 'id']).execute()).map((m) => [m.code, m.id]),
  );
});

/** Panadol: a tablet at 5 and a strip of 10 at 45. */
const panadol = async () => {
  const who = await signIn(app, 'manager');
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

const sell = async (who: Signed, body: Record<string, unknown>) => {
  const res = await as(app, who, 'post', '/sales').send({ idempotencyKey: randomUUID(), ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
};
const cash = (amount: string) => [{ methodId: methods.CASH, amount }];

/**
 * A day with an exception of every kind. Almaz rings up 274.25 (voided sale included): a void of 45, a return of
 * 45, discounts of 2.25 and 13.50 (the second above her 10 % with Senior's approval), a lot chosen over FEFO, a
 * Telebirr reference taken again with Boss's approval, and a drawer 4.25 short. Kebede's drawer is 5 over. Tsion
 * writes off 1200 birr of stock, above her 1000, with Boss's approval.
 */
const aDay = async () => {
  const p = await panadol();
  await receive(p.id, 'FIRST', 100, 100, locations.sellable, '2');
  const opened = await receive(p.id, 'OPENED', 100, 200, locations.sellable, '2');
  const stored = await receive(p.id, 'STORE', 600, 300, locations.store, '2');
  const manager = await signIn(app, 'manager');
  const till = async (name: string) => (await as(app, manager, 'post', '/cash-drawers').send({ name })).body.id;
  const shift = async (who: Signed, name: string) => {
    const res = await as(app, who, 'post', '/shifts').send({ drawerId: await till(name), openingFloat: '100' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };
  const almazShift = await shift(almaz, 'Till 1');
  const kebedeShift = await shift(kebede, 'Till 2');

  const plain = await sell(almaz, { lines: [{ unitId: p.strip, quantity: 2 }], payments: cash('90') });
  const small = await sell(almaz, {
    lines: [{ unitId: p.strip, quantity: 1, discount: { percent: '5' } }],
    payments: cash('42.75'),
  });
  const approved = await sell(almaz, {
    lines: [{ unitId: p.strip, quantity: 2, discount: { percent: '15' } }],
    payments: cash('76.50'),
    approval: approval('senior', 'Loyal customer'),
  });
  const chosen = await sell(almaz, {
    lines: [
      { unitId: p.tablet, quantity: 2, lot: { lotId: opened, locationId: locations.sellable, reason: 'Opened strip' } },
    ],
    payments: cash('10'),
  });
  const voided = await sell(almaz, { lines: [{ unitId: p.strip, quantity: 1 }], payments: cash('45') });
  expect((await as(app, almaz, 'post', `/sales/${voided.id}/void`).send({ reason: 'Rang up twice' })).status).toBe(200);
  const telebirr = [{ methodId: methods.TELEBIRR, amount: '5', reference: 'TX-1' }];
  await sell(almaz, { lines: [{ unitId: p.tablet, quantity: 1 }], payments: telebirr });
  const again = await sell(almaz, {
    lines: [{ unitId: p.tablet, quantity: 1 }],
    payments: telebirr,
    referenceApproval: approval('boss', 'Customer paid twice'),
  });
  const returned = await as(app, almaz, 'post', '/sale-returns').send({
    idempotencyKey: randomUUID(),
    saleId: plain.id,
    reason: 'Customer changed their mind',
    refund: { methodId: methods.CASH },
    lines: [{ lineNo: 1, quantity: 1, restock: true }],
  });
  expect(returned.status, JSON.stringify(returned.body)).toBe(201);
  // Expected: 100 + 90 + 42.75 + 76.50 + 10 − 45 = 274.25; counted 270.
  const closeAlmaz = await as(app, almaz, 'post', `/shifts/${almazShift}/close`).send({
    denominations: { '100': 2, '50': 1, '10': 2 },
    varianceNote: 'Short at close',
  });
  expect(closeAlmaz.status, JSON.stringify(closeAlmaz.body)).toBe(200);

  await sell(kebede, { lines: [{ unitId: p.tablet, quantity: 1 }], payments: cash('5') });
  const closeKebede = await as(app, kebede, 'post', `/shifts/${kebedeShift}/close`).send({
    denominations: { '100': 1, '10': 1 },
    varianceNote: 'A note too many',
  });
  expect(closeKebede.status, JSON.stringify(closeKebede.body)).toBe(200);

  const adjusted = await as(app, tsion, 'post', '/stock-adjustments').send({
    reason: 'breakage',
    note: 'Water damage',
    lines: [{ lotId: stored, locationId: locations.store, productUnitId: p.tablet, quantity: -600 }],
    approval: approval('boss', 'Checked the damaged cartons'),
  });
  expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(201);

  return { small, approved, chosen, voided, again, returned: returned.body as { id: string; number: string } };
};

const report = (who: Signed, query: Record<string, string> = {}) =>
  as(app, who, 'get', '/reports/exceptions').query({ from: today(), to: today(), ...query });
const documents = (who: Signed, query: Record<string, string>) =>
  as(app, who, 'get', '/reports/exceptions/documents').query({ from: today(), to: today(), ...query });
const userId = (username: string) =>
  db
    .selectFrom('app_user')
    .select('id')
    .where('username', '=', username)
    .executeTakeFirstOrThrow()
    .then((u) => u.id);

describe('GET /reports/exceptions', () => {
  it("gives each user's exceptions with a count and an amount, flagging a share of voids above the limit", async () => {
    await aDay();
    const res = await report(auditor);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as ExceptionsReport;
    expect(body).toMatchObject({
      scope: 'branch',
      branch: { id: branchId },
      voidShareLimit: 5,
      discountShareLimit: 10,
    });
    expect(
      body.users.map((u) => [u.user.username, u.sales, u.saleCount, u.voidShare, u.discountShare, u.flags]),
    ).toEqual([
      // Voids 45 of 274.25 = 16.4 %, above 5 %; discounts 15.75 = 5.7 %, within 10 %.
      ['almaz', '274.25', 7, '16.4', '5.7', ['voids']],
      ['kebede', '5.00', 1, '0.0', '0.0', []],
      ['tsion', '0.00', 0, null, null, []],
    ]);
    const [a, k, t] = body.users;
    expect(a!.figures).toEqual({
      shortage: { count: 1, amount: '4.25' },
      overage: { count: 0, amount: '0.00' },
      void: { count: 1, amount: '45.00' },
      return: { count: 1, amount: '45.00' },
      discount: { count: 2, amount: '15.75' },
      discountAboveLimit: { count: 1, amount: '13.50' },
      fefoOverride: { count: 1, amount: null },
      referenceOverride: { count: 1, amount: null },
      adjustmentAboveLimit: { count: 0, amount: '0.00' },
      allergyOverride: { count: 0, amount: '0.00' },
      lateEntry: { count: 0, amount: '0.00' },
      batchCorrection: { count: 0, amount: '0.00' },
    });
    expect(k!.figures.overage).toEqual({ count: 1, amount: '5.00' });
    expect(t!.figures.adjustmentAboveLimit).toEqual({ count: 1, amount: '1200.00' });
    expect(body.totals).toMatchObject({
      shortage: { count: 1, amount: '4.25' },
      overage: { count: 1, amount: '5.00' },
      adjustmentAboveLimit: { count: 1, amount: '1200.00' },
    });
  });

  it('agrees with the documents and the audit log', async () => {
    // The audit log is never emptied between tests: count only what this one writes.
    const mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
    await aDay();
    const { totals } = (await report(auditor)).body as ExceptionsReport;
    const one = async <T>(query: ReturnType<typeof sql<T>>) => (await query.execute(db)).rows[0] as T;
    type Row = { count: number; amount: string | null };
    const figure = (row: Row) => ({ count: row.count, amount: row.amount });
    const day = today();

    expect(totals.shortage).toEqual(
      figure(
        await one(sql<Row>`SELECT count(*)::int AS count, coalesce(sum(-variance), 0)::numeric(14,2)::text AS amount
          FROM shift WHERE status = 'closed' AND variance < 0 AND business_date = ${day}`),
      ),
    );
    expect(totals.void).toEqual(
      figure(
        await one(sql<Row>`SELECT count(*)::int AS count, coalesce(sum(s.total), 0)::numeric(14,2)::text AS amount
          FROM sale_void v JOIN sale s ON s.id = v.sale_id WHERE v.business_date = ${day}`),
      ),
    );
    expect(totals.return).toEqual(
      figure(
        await one(sql<Row>`SELECT count(*)::int AS count, coalesce(sum(total), 0)::numeric(14,2)::text AS amount
          FROM sale_return WHERE business_date = ${day}`),
      ),
    );
    expect(totals.discountAboveLimit).toEqual(
      figure(
        await one(sql<Row>`SELECT count(*)::int AS count, coalesce(sum(discount_total), 0)::numeric(14,2)::text AS amount
          FROM sale WHERE discount_approval_id IS NOT NULL AND business_date = ${day}`),
      ),
    );
    expect(totals.fefoOverride.count).toBe(
      (
        await one(sql<Row>`SELECT count(*)::int AS count FROM audit_event
          WHERE action = 'stock.fefo_override' AND seq > ${mark}`)
      ).count,
    );
    expect(totals.referenceOverride.count).toBe(
      (
        await one(
          sql<Row>`SELECT count(*)::int AS count FROM approval WHERE permission_code = 'payments.reuse_reference'`,
        )
      ).count,
    );
    expect(totals.adjustmentAboveLimit).toEqual(
      figure(
        await one(sql<Row>`SELECT count(*)::int AS count, coalesce(sum(abs(value)), 0)::numeric(14,2)::text AS amount
          FROM stock_adjustment WHERE approval_id IS NOT NULL AND business_date = ${day}`),
      ),
    );
  });

  it('flags by the settings, and flags nothing without a limit', async () => {
    await aDay();
    await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'reports.void_share_flag_percent',
      value: null,
      branchId: null,
    });
    await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'reports.discount_share_flag_percent',
      value: 5,
      branchId: null,
    });
    const body = (await report(auditor)).body as ExceptionsReport;
    expect(body).toMatchObject({ voidShareLimit: null, discountShareLimit: 5 });
    expect(body.users[0]).toMatchObject({ user: { username: 'almaz' }, flags: ['discounts'] });
  });

  it('leaves out other days, and asks for audit.view and a period that runs forward', async () => {
    await aDay();
    const earlier = (await report(auditor, { from: addDays(today(), -5), to: addDays(today(), -1) }))
      .body as ExceptionsReport;
    expect(earlier.users).toEqual([]);
    expect((await report(almaz)).status).toBe(403);
    const backwards = await report(auditor, { from: today(), to: addDays(today(), -1) });
    expect([backwards.status, backwards.body.error?.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('GET /reports/exceptions/documents', () => {
  it('opens the documents behind a figure, with the approver and the reason, a page at a time', async () => {
    const day = await aDay();
    const almazId = await userId('almaz');
    const docs = async (kind: string, extra: Record<string, string> = {}) => {
      const res = await documents(auditor, { userId: almazId, kind, ...extra });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as ExceptionDocuments;
    };

    const discounts = await docs('discount');
    expect(discounts.total).toBe(2);
    expect(discounts.documents.map((d) => [d.type, d.id, d.amount]).sort()).toEqual(
      [
        ['sale', day.small.id, '2.25'],
        ['sale', day.approved.id, '13.50'],
      ].sort(),
    );
    const page = await docs('discount', { page: '2', pageSize: '1' });
    expect([page.total, page.documents.length]).toEqual([2, 1]);

    expect((await docs('discountAboveLimit')).documents).toEqual([
      expect.objectContaining({
        type: 'sale',
        id: day.approved.id,
        number: day.approved.number,
        businessDate: today(),
        amount: '13.50',
        note: 'Loyal customer',
        approvedBy: 'senior Bekele',
      }),
    ]);
    expect((await docs('void')).documents).toEqual([
      // The void opens the voided sale.
      expect.objectContaining({ type: 'sale_void', id: day.voided.id, amount: '45.00', note: 'Rang up twice' }),
    ]);
    expect((await docs('return')).documents).toEqual([
      expect.objectContaining({ type: 'sale_return', id: day.returned.id, amount: '45.00' }),
    ]);
    expect((await docs('fefoOverride')).documents).toEqual([
      expect.objectContaining({ type: 'sale', id: day.chosen.id, number: day.chosen.number, amount: null }),
    ]);
    expect((await docs('referenceOverride')).documents).toEqual([
      expect.objectContaining({ id: day.again.id, note: 'TX-1', approvedBy: 'boss Bekele', amount: null }),
    ]);
    expect((await docs('shortage')).documents).toEqual([
      expect.objectContaining({ type: 'shift', amount: '4.25', note: 'Short at close' }),
    ]);
    expect((await documents(almaz, { userId: almazId, kind: 'void' })).status).toBe(403);
  });
});
