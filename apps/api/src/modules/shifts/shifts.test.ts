import type { Shift } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { requireOpenShift } from './index.js';

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let manager: Signed;
let almaz: Signed;
let kebede: Signed;
let auditor: Signed;
let admin: Signed;
let almazId: string;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['day.close'] });
  manager = await signIn(app, 'manager');
  almazId = await addStaff(db, 'almaz', { branchIds: [branchId], roles: ['cashier'] });
  almaz = await signIn(app, 'almaz');
  await addStaff(db, 'kebede', { branchIds: [branchId], roles: ['cashier'] });
  kebede = await signIn(app, 'kebede');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'admin', { branchIds: [branchId], permissions: ['settings.manage'] });
  admin = await signIn(app, 'admin');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const drawer = async (name = 'Till 1') => {
  const res = await as(app, manager, 'post', '/cash-drawers').send({ name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};
const open = (who: Signed, drawerId: string, openingFloat = '500') =>
  as(app, who, 'post', '/shifts').send({ drawerId, openingFloat });
const opened = async (who: Signed, drawerId: string, openingFloat = '500') => {
  const res = await open(who, drawerId, openingFloat);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Shift;
};
const move = (who: Signed, shiftId: string, kind: 'pay_in' | 'pay_out', amount: string, reason = 'Change') =>
  as(app, who, 'post', `/shifts/${shiftId}/cash-movements`).send({ kind, amount, reason });
const close = (who: Signed, shiftId: string, denominations: Record<string, number>, varianceNote?: string) =>
  as(app, who, 'post', `/shifts/${shiftId}/close`).send({ denominations, ...(varianceNote ? { varianceNote } : {}) });
const actions = async (action: string) =>
  (
    await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', action)
      .orderBy('seq')
      .execute()
  ).map((event) => ({ entityId: event.entity_id, data: event.data }));

describe('cash drawers', () => {
  it('are kept by whoever closes the day, read by the cashiers, and named once per branch', async () => {
    const id = await drawer('Till 1');
    expect((await actions('cash_drawer.created')).map((e) => e.entityId)).toEqual([id]);
    expect((await as(app, manager, 'post', '/cash-drawers').send({ name: 'till 1' })).body.error).toMatchObject({
      code: 'ALREADY_EXISTS',
      details: { field: 'name' },
    });
    expect((await as(app, almaz, 'post', '/cash-drawers').send({ name: 'Till 2' })).body.error.code).toBe('FORBIDDEN');
    expect((await as(app, almaz, 'get', '/cash-drawers')).body.drawers).toEqual([
      { id, name: 'Till 1', isActive: true },
    ]);
    const renamed = await as(app, manager, 'patch', `/cash-drawers/${id}`).send({ name: 'Front till' });
    expect(renamed.body).toEqual({ id, name: 'Front till', isActive: true });
  });
});

describe('opening a shift', () => {
  it('opens one shift per drawer and per user, blind to the cashier', async () => {
    const till1 = await drawer('Till 1');
    const till2 = await drawer('Till 2');
    const shift = await opened(almaz, till1, '500');
    expect(shift).toMatchObject({
      status: 'open',
      drawer: { id: till1, name: 'Till 1' },
      user: { id: almazId },
      openingFloat: '500.00',
      payIns: '0.00',
      payOuts: '0.00',
      cashSales: null,
      expectedCash: null,
      closedAt: null,
      movements: [],
    });
    expect(shift.number).toMatch(/-SHF-\d{4}-000001$/);
    expect((await actions('shift.opened')).map((e) => e.entityId)).toEqual([shift.id]);

    expect((await open(almaz, till2)).body.error).toMatchObject({
      code: 'SHIFT_ALREADY_OPEN',
      details: { reason: 'user', number: shift.number },
    });
    expect((await open(kebede, till1)).body.error).toMatchObject({
      code: 'SHIFT_ALREADY_OPEN',
      details: { reason: 'drawer', number: shift.number },
    });
    expect((await as(app, almaz, 'get', '/shifts/current')).body.shift).toMatchObject({
      id: shift.id,
      expectedCash: null,
    });
    expect((await as(app, kebede, 'get', '/shifts/current')).body).toEqual({ shift: null });
  });

  it('needs an active drawer of the branch, and keeps a drawer in use switched on', async () => {
    const till = await drawer();
    const off = await drawer('Old till');
    await as(app, manager, 'patch', `/cash-drawers/${off}`).send({ isActive: false });
    expect((await open(almaz, off)).body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    await opened(almaz, till);
    const refused = await as(app, manager, 'patch', `/cash-drawers/${till}`).send({ isActive: false });
    expect(refused.body.error.details.issues[0].path).toEqual(['body', 'isActive']);
    expect((await open(almaz, till, '-1')).status).toBe(400);
  });

  it('lets only one of two openings of the same drawer at the same moment win', async () => {
    const till = await drawer();
    const results = await Promise.all([open(almaz, till), open(kebede, till)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error).toMatchObject({ code: 'SHIFT_ALREADY_OPEN', details: { reason: 'drawer' } });
    expect(await db.selectFrom('shift').select('id').where('status', '=', 'open').execute()).toHaveLength(1);
  });

  it('lets only one of two openings by the same user at the same moment win', async () => {
    const [till1, till2] = [await drawer('Till 1'), await drawer('Till 2')];
    const results = await Promise.all([open(almaz, till1), open(almaz, till2)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.details.reason).toBe('user');
  });

  it('is what the counter needs before it sells', async () => {
    await expect(requireOpenShift(db, branchId, almazId)).rejects.toMatchObject({ code: 'SHIFT_NOT_OPEN' });
    const shift = await opened(almaz, await drawer());
    expect(await requireOpenShift(db, branchId, almazId)).toEqual({ id: shift.id });
  });
});

describe('paying in and out', () => {
  it('records each with its reason, audited; a pay-out cannot take more than the drawer holds', async () => {
    const shift = await opened(almaz, await drawer(), '500');
    expect((await move(almaz, shift.id, 'pay_in', '200', 'Change from the bank')).status).toBe(201);
    const short = await move(almaz, shift.id, 'pay_out', '700.01', 'Delivery');
    expect(short.body.error).toMatchObject({ code: 'CASH_INSUFFICIENT', details: { available: '700.00' } });
    const paid = await move(almaz, shift.id, 'pay_out', '100', 'Delivery fee');
    expect(paid.body).toMatchObject({ payIns: '200.00', payOuts: '100.00', expectedCash: null });
    expect((paid.body as Shift).movements.map((m) => [m.kind, m.amount, m.reason, m.createdBy.id])).toEqual([
      ['pay_in', '200.00', 'Change from the bank', almazId],
      ['pay_out', '100.00', 'Delivery fee', almazId],
    ]);
    expect((await actions('shift.paid_in')).map((e) => e.data)).toEqual([
      expect.objectContaining({ amount: '200.00', reason: 'Change from the bank' }),
    ]);
    expect(await actions('shift.paid_out')).toHaveLength(1);
    expect((await move(almaz, shift.id, 'pay_in', '0')).status).toBe(400);
    expect((await move(almaz, shift.id, 'pay_in', '5', ' ')).status).toBe(400);
  });

  it('is only for the shift’s cashier, or a manager', async () => {
    const shift = await opened(almaz, await drawer());
    expect((await move(kebede, shift.id, 'pay_in', '5')).body.error.code).toBe('NOT_FOUND');
    expect((await move(auditor, shift.id, 'pay_in', '5')).body.error.code).toBe('FORBIDDEN');
    expect((await move(manager, shift.id, 'pay_in', '5')).status).toBe(201);
  });
});

describe('closing a shift', () => {
  it('records the blind count, the expected cash derived from the documents and the variance', async () => {
    const shift = await opened(almaz, await drawer(), '500');
    await move(almaz, shift.id, 'pay_in', '200.50');
    await move(almaz, shift.id, 'pay_out', '100');
    // 600.50 expected: 3 × 200 + 1 × 0.50.
    const closed = await close(almaz, shift.id, { '200': 3, '0.50': 1, '100': 0 });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({
      status: 'closed',
      countedCash: '600.50',
      expectedCash: '600.50',
      variance: '0.00',
      cashSales: '0.00',
      cashRefunds: '0.00',
      denominations: { '200': 3, '0.50': 1 },
      varianceNote: null,
      closedBy: { id: almazId },
    });
    expect((await actions('shift.closed')).map((e) => e.data)).toEqual([
      expect.objectContaining({ counted: '600.50', expected: '600.50', variance: '0.00' }),
    ]);

    // One source of truth (ADR-0016): what the close recorded is what the documents add up to.
    const { rows } = await sql<{ derived: string; stored: string }>`
      SELECT (s.opening_float
        + coalesce(sum(m.amount) FILTER (WHERE m.kind = 'pay_in'), 0)
        - coalesce(sum(m.amount) FILTER (WHERE m.kind = 'pay_out'), 0))::text AS derived,
        s.expected_cash::text AS stored
      FROM shift s LEFT JOIN cash_movement m ON m.shift_id = s.id
      WHERE s.id = ${shift.id} GROUP BY s.id`.execute(db);
    expect(rows[0]!.derived).toBe(rows[0]!.stored);

    expect((await move(almaz, shift.id, 'pay_in', '5')).body.error.code).toBe('SHIFT_NOT_OPEN');
    expect((await close(almaz, shift.id, { '200': 3 })).body.error.code).toBe('SHIFT_NOT_OPEN');
    expect(await pgErrorCode(sql`UPDATE shift SET variance_note = 'x' WHERE id = ${shift.id}`.execute(db))).toBe(
      '23001',
    );
    expect(await pgErrorCode(sql`DELETE FROM cash_movement`.execute(db))).not.toBeNull();
    // The drawer is free again.
    expect((await open(kebede, shift.drawer.id)).status).toBe(201);
  });

  it('asks for a note when the count is off by more than the setting allows', async () => {
    const shift = await opened(almaz, await drawer(), '500');
    expect((await close(almaz, shift.id, { '200': 2, '50': 1, '10': 4, '5': 1 })).body.error).toMatchObject({
      code: 'VARIANCE_NOTE_REQUIRED',
    });
    const closed = await close(almaz, shift.id, { '200': 2, '50': 1, '10': 4, '5': 1 }, 'A 5 birr note missing');
    expect(closed.body).toMatchObject({ variance: '-5.00', varianceNote: 'A 5 birr note missing' });

    const set = await as(app, admin, 'put', '/settings/shift.variance_note_threshold').send({
      scope: 'organization',
      value: '10',
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const next = await opened(kebede, shift.drawer.id, '100');
    expect((await close(kebede, next.id, { '100': 1, '5': 1 })).body).toMatchObject({ variance: '5.00' });
  });

  it('lets a manager close another user’s shift, never another cashier', async () => {
    const shift = await opened(almaz, await drawer(), '100');
    expect((await close(kebede, shift.id, { '100': 1 })).body.error.code).toBe('NOT_FOUND');
    const closed = await close(manager, shift.id, { '100': 1 });
    expect(closed.body).toMatchObject({
      status: 'closed',
      closedBy: { name: 'manager Bekele' },
      user: { id: almazId },
    });
  });
});

describe('shift reports', () => {
  it('shows a cashier only their own shifts, and the auditor every shift with its expected cash', async () => {
    const mine = await opened(almaz, await drawer('Till 1'), '300');
    const theirs = await opened(kebede, await drawer('Till 2'), '200');
    expect((await as(app, almaz, 'get', '/shifts')).body).toMatchObject({ total: 1, shifts: [{ id: mine.id }] });
    expect((await as(app, almaz, 'get', `/shifts/${theirs.id}`)).body.error.code).toBe('NOT_FOUND');
    const all = await as(app, auditor, 'get', '/shifts?status=open');
    expect(all.body.total).toBe(2);
    expect((await as(app, auditor, 'get', '/shifts?search=kebede')).body.shifts.map((s: Shift) => s.id)).toEqual([
      theirs.id,
    ]);
    expect((await as(app, auditor, 'get', `/shifts?search=${mine.number.slice(-6)}`)).body.total).toBe(1);
    expect((await as(app, auditor, 'get', `/shifts/${mine.id}`)).body).toMatchObject({
      expectedCash: '300.00',
      cashSales: '0.00',
    });
    expect((await as(app, auditor, 'get', '/shifts/current')).body.error.code).toBe('FORBIDDEN');
    expect((await as(app, auditor, 'post', `/shifts/${mine.id}/close`).send({ denominations: {} })).status).toBe(403);
  });
});
