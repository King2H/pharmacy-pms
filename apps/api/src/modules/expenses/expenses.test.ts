import { randomUUID } from 'node:crypto';
import { addDays, businessDate } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

let app: ReturnType<typeof createApp>;
let branchId: string;
let finance: Signed;
let auditor: Signed;
let cashier: Signed;
let otherCashier: Signed;
let manager: Signed;
let rentId: string;
let utilitiesId: string;
let drawerId: string;
let mark: string;

const today = () => businessDate(new Date());
const year = () => today().slice(0, 4);

beforeEach(async () => {
  await resetBusinessData(owner);
  branchId = (await setupInstallation(db, setupRequest())).branch.id;
  app = createApp({ db });
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'almaz', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'almaz');
  await addStaff(db, 'kebede', { branchIds: [branchId], roles: ['cashier'] });
  otherCashier = await signIn(app, 'kebede');
  await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['day.close'] });
  manager = await signIn(app, 'manager');
  const category = async (code: string) =>
    (await db.selectFrom('expense_category').select('id').where('code', '=', code).executeTakeFirstOrThrow()).id;
  rentId = await category('RENT');
  utilitiesId = await category('UTILITIES');
  drawerId = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const record = (who: Signed, body: Record<string, unknown>) =>
  as(app, who, 'post', '/expenses').send({
    idempotencyKey: randomUUID(),
    categoryId: rentId,
    payee: 'Bole landlord',
    amount: '15000',
    ...body,
  });

const openShift = async (who: Signed, openingFloat = '1000') => {
  const res = await as(app, who, 'post', '/shifts').send({ drawerId, openingFloat });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('action', '=', action)
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const closeDay = async (date: string) => {
  const closer = await db
    .selectFrom('app_user')
    .select('id')
    .where('username', '=', 'manager')
    .executeTakeFirstOrThrow();
  await db.insertInto('day_close').values({ branch_id: branchId, business_date: date, closed_by: closer.id }).execute();
};

describe('expense categories', () => {
  it('start with the seeded list, are found by keyword in either language, and kept by finance', async () => {
    const all = await as(app, cashier, 'get', '/expense-categories');
    expect(all.status).toBe(200);
    expect(all.body.categories.map((c: { code: string }) => c.code)).toEqual([
      'UTILITIES',
      'LICENCES',
      'OTHER',
      'RENT',
      'MAINTENANCE',
      'SALARIES',
      'TRANSPORT',
    ]);
    expect((await as(app, auditor, 'get', '/expense-categories?search=water')).body.categories).toEqual([
      {
        id: utilitiesId,
        code: 'UTILITIES',
        nameEn: 'Electricity, water and internet',
        nameAm: expect.any(String),
        isActive: true,
      },
    ]);
    expect(
      (await as(app, finance, 'get', `/expense-categories?search=${encodeURIComponent('ኪራይ')}`)).body.categories,
    ).toHaveLength(1);

    const created = await as(app, finance, 'post', '/expense-categories').send({
      code: 'bank_fees',
      nameEn: 'Bank fees',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      code: 'BANK_FEES',
      nameEn: 'Bank fees',
      nameAm: null,
      isActive: true,
    });
    expect(
      (await as(app, finance, 'post', '/expense-categories').send({ code: 'BF', nameEn: 'bank FEES' })).body.error,
    ).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'nameEn' } });
    expect(
      (await as(app, cashier, 'post', '/expense-categories').send({ code: 'X', nameEn: 'X' })).body.error.code,
    ).toBe('FORBIDDEN');

    const off = await as(app, finance, 'patch', `/expense-categories/${created.body.id}`).send({
      nameAm: 'የባንክ ክፍያ',
      isActive: false,
    });
    expect(off.body).toMatchObject({ code: 'BANK_FEES', nameAm: 'የባንክ ክፍያ', isActive: false });
    expect((await as(app, finance, 'get', '/expense-categories')).body.categories).toHaveLength(7);
    expect((await as(app, finance, 'get', '/expense-categories?status=inactive')).body.categories).toHaveLength(1);
    expect(
      (await record(finance, { categoryId: created.body.id, method: 'cash' })).body.error.details.issues[0],
    ).toMatchObject({
      path: ['body', 'categoryId'],
      message: 'The category is switched off',
    });

    expect(await auditOf('expense_category.created')).toEqual([
      { entity_id: created.body.id, data: { category: created.body } },
    ]);
    expect(await auditOf('expense_category.updated')).toEqual([
      { entity_id: created.body.id, data: { before: created.body, after: off.body } },
    ]);
  });
});

describe('expenses', () => {
  it('are numbered, dated today unless entered, and never in the future or a closed day', async () => {
    const rent = await record(finance, {
      method: 'bank_transfer',
      reference: 'FT26001',
      vatAmount: '1956.52',
      description: 'December rent',
    });
    expect(rent.status, JSON.stringify(rent.body)).toBe(201);
    expect(rent.body).toEqual({
      id: expect.any(String),
      number: `B01-EXP-${year()}-000001`,
      status: 'posted',
      expenseDate: today(),
      category: { id: rentId, code: 'RENT', nameEn: 'Rent', nameAm: expect.any(String) },
      payee: 'Bole landlord',
      description: 'December rent',
      amount: '15000.00',
      vatAmount: '1956.52',
      method: 'bank_transfer',
      reference: 'FT26001',
      fromDrawer: false,
      shift: null,
      createdBy: { id: expect.any(String), name: expect.any(String) },
      createdAt: expect.any(String),
      voidReason: null,
      voidedBy: null,
      voidedAt: null,
      attachments: [],
    });
    expect(await auditOf('expense.recorded')).toEqual([
      {
        entity_id: rent.body.id,
        data: expect.objectContaining({ number: rent.body.number, amount: '15000.00', reference: 'FT26001' }),
      },
    ]);

    const earlier = await record(finance, { method: 'cash', expenseDate: addDays(today(), -3) });
    expect([earlier.status, earlier.body.expenseDate]).toEqual([201, addDays(today(), -3)]);
    const future = await record(finance, { method: 'cash', expenseDate: addDays(today(), 1) });
    expect(future.body.error.details.issues[0].path).toEqual(['body', 'expenseDate']);

    await closeDay(addDays(today(), -1));
    const closed = await record(finance, { method: 'cash', expenseDate: addDays(today(), -2) });
    expect(closed.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'expenseDate'],
      message: expect.stringContaining('is closed'),
    });
  });

  it('take a reference once per method, shared with supplier payments; reuse needs an approval', async () => {
    const first = await record(finance, { method: 'mobile_money', reference: 'TB12 34' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await record(finance, { method: 'mobile_money', reference: 'tb1234' });
    expect([again.status, again.body.error?.code]).toEqual([409, 'PAYMENT_REFERENCE_USED']);
    expect(again.body.error.details).toMatchObject({ document: { type: 'expense', number: first.body.number } });
    expect((await record(finance, { method: 'cheque', reference: 'TB1234' })).status).toBe(201);
    expect((await record(finance, { method: 'cash', reference: 'R1' })).status).toBe(400);

    const row = await db
      .selectFrom('payment_reference')
      .select('scope')
      .where('document_id', '=', first.body.id)
      .executeTakeFirstOrThrow();
    expect(row.scope).toBe('paid:mobile_money');

    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'], pin: true });
    const approved = await record(finance, {
      method: 'mobile_money',
      reference: 'TB1234',
      referenceApproval: { username: 'boss', pin: STAFF_PIN, reason: 'Paid two bills in one transfer' },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
  });

  it('sent again with the same key are recorded once; the key with another request is refused (#186)', async () => {
    const shiftId = await openShift(cashier, '1000');
    const count = async () =>
      Number(
        (
          await db
            .selectFrom('expense')
            .select((e) => e.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const idempotencyKey = randomUUID();
    const water = { idempotencyKey, payee: 'Water delivery', method: 'cash', fromDrawer: true, amount: '250' };

    const first = await record(cashier, water);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await record(cashier, water);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, number: first.body.number });
    expect(await count()).toBe(1);
    expect((await as(app, manager, 'get', `/shifts/${shiftId}`)).body).toMatchObject({ expectedCash: '750.00' });

    // Two presses at once wait for each other: one expense.
    const pressed = { ...water, idempotencyKey: randomUUID() };
    const [a, b] = await Promise.all([record(cashier, pressed), record(cashier, pressed)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await count()).toBe(2);
    expect((await as(app, manager, 'get', `/shifts/${shiftId}`)).body).toMatchObject({ expectedCash: '500.00' });

    const reused = await record(cashier, { ...water, amount: '300' });
    expect([reused.status, reused.body.error?.code, reused.body.error?.details]).toEqual([
      409,
      'IDEMPOTENCY_KEY_REUSED',
      { number: first.body.number },
    ]);
    expect(await count()).toBe(2);
    expect((await record(cashier, { ...water, idempotencyKey: undefined })).status).toBe(400);

    // A transfer sent again takes its reference once, and needs no approval for it.
    const rent = { idempotencyKey: randomUUID(), method: 'bank_transfer', reference: 'FT26777' };
    expect((await record(finance, rent)).status).toBe(201);
    const rentAgain = await record(finance, rent);
    expect(rentAgain.status, JSON.stringify(rentAgain.body)).toBe(200);
    expect(await count()).toBe(3);
  });

  it('paid from the drawer leave the shift, which must hold the cash; a void in the open shift puts it back', async () => {
    const shiftId = await openShift(cashier, '1000');
    const tooMuch = await record(cashier, { method: 'cash', fromDrawer: true, amount: '1000.01' });
    expect([tooMuch.status, tooMuch.body.error?.code]).toEqual([409, 'CASH_INSUFFICIENT']);

    const water = await record(cashier, {
      categoryId: utilitiesId,
      payee: 'Water delivery',
      method: 'cash',
      fromDrawer: true,
      amount: '250',
    });
    expect(water.status, JSON.stringify(water.body)).toBe(201);
    expect(water.body).toMatchObject({ fromDrawer: true, shift: { id: shiftId } });
    const shift = (await as(app, manager, 'get', `/shifts/${shiftId}`)).body;
    expect(shift).toMatchObject({ cashExpenses: '250.00', expectedCash: '750.00' });
    // The cashier's count stays blind.
    expect((await as(app, cashier, 'get', `/shifts/${shiftId}`)).body).toMatchObject({
      cashExpenses: null,
      expectedCash: null,
    });

    const voided = await as(app, finance, 'post', `/expenses/${water.body.id}/void`).send({ reason: 'Paid twice' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toMatchObject({
      status: 'voided',
      voidReason: 'Paid twice',
      voidedBy: { id: expect.any(String) },
    });
    expect((await as(app, manager, 'get', `/shifts/${shiftId}`)).body).toMatchObject({
      cashExpenses: '0.00',
      expectedCash: '1000.00',
    });
    expect(await auditOf('expense.voided')).toEqual([
      { entity_id: water.body.id, data: expect.objectContaining({ reason: 'Paid twice', cashReturned: true }) },
    ]);
    const twice = await as(app, finance, 'post', `/expenses/${water.body.id}/void`).send({ reason: 'Again' });
    expect([twice.status, twice.body.error?.code]).toEqual([409, 'EXPENSE_STATUS']);
  });

  it('voided after their shift closed leave its count as it was; in a closed day they are not voided', async () => {
    const shiftId = await openShift(cashier, '500');
    const taxi = await record(cashier, { categoryId: utilitiesId, method: 'cash', fromDrawer: true, amount: '100' });
    const closed = await as(app, cashier, 'post', `/shifts/${shiftId}/close`).send({ denominations: { '200': 2 } });
    expect(closed.body).toMatchObject({ status: 'closed', expectedCash: '400.00', variance: '0.00' });

    const voided = await as(app, finance, 'post', `/expenses/${taxi.body.id}/void`).send({ reason: 'Wrong category' });
    expect(voided.status).toBe(200);
    expect((await as(app, manager, 'get', `/shifts/${shiftId}`)).body).toMatchObject({
      cashExpenses: '100.00',
      expectedCash: '400.00',
    });
    expect((await auditOf('expense.voided'))[0]?.data).toMatchObject({ cashReturned: false });

    const old = await record(finance, { method: 'cash', expenseDate: addDays(today(), -2) });
    await closeDay(addDays(today(), -1));
    const late = await as(app, finance, 'post', `/expenses/${old.body.id}/void`).send({ reason: 'Late' });
    expect([late.status, late.body.error?.code]).toEqual([409, 'DAY_CLOSED']);
  });

  it('by a cashier are cash from their own open shift, today; they see only their own', async () => {
    const noShift = await record(cashier, { method: 'cash', fromDrawer: true, amount: '10' });
    expect([noShift.status, noShift.body.error?.code]).toEqual([409, 'SHIFT_NOT_OPEN']);
    await openShift(cashier);
    expect((await record(cashier, { method: 'cash', amount: '10' })).body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'finance.manage' },
    });
    expect(
      (await record(cashier, { method: 'cash', fromDrawer: true, amount: '10', expenseDate: addDays(today(), -1) }))
        .body.error.code,
    ).toBe('FORBIDDEN');
    expect((await record(cashier, { method: 'cheque', reference: '000123' })).body.error.code).toBe('FORBIDDEN');

    const own = await record(cashier, { method: 'cash', fromDrawer: true, amount: '10' });
    expect(own.status).toBe(201);
    expect((await as(app, cashier, 'get', `/expenses/${own.body.id}`)).status).toBe(200);
    expect((await as(app, otherCashier, 'get', `/expenses/${own.body.id}`)).status).toBe(404);
    expect((await as(app, cashier, 'get', '/expenses')).body.error.code).toBe('FORBIDDEN');
    expect(
      (await as(app, cashier, 'post', `/expenses/${own.body.id}/void`).send({ reason: 'x' })).body.error.code,
    ).toBe('FORBIDDEN');
    expect((await as(app, auditor, 'post', '/expenses').send({})).body.error.code).toBe('FORBIDDEN');
  });

  it('are listed by period, category and payee, with posted totals by category', async () => {
    await record(finance, { method: 'cash', amount: '15000', expenseDate: addDays(today(), -10) });
    await record(finance, {
      categoryId: utilitiesId,
      payee: 'Ethiopian Electric Utility',
      method: 'cash',
      amount: '1150',
      vatAmount: '150',
    });
    await record(finance, {
      categoryId: utilitiesId,
      payee: 'Ethio Telecom',
      method: 'mobile_money',
      reference: 'TT1',
      amount: '600',
    });
    const voided = await record(finance, {
      categoryId: utilitiesId,
      payee: 'Ethio Telecom',
      method: 'cash',
      amount: '99',
    });
    await as(app, finance, 'post', `/expenses/${voided.body.id}/void`).send({ reason: 'Duplicate' });

    const all = await as(app, auditor, 'get', '/expenses');
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ total: 3, totalAmount: '16750.00', totalVat: '150.00' });
    expect(all.body.byCategory).toEqual([
      { category: expect.objectContaining({ code: 'RENT' }), count: 1, amount: '15000.00', vatAmount: '0.00' },
      { category: expect.objectContaining({ code: 'UTILITIES' }), count: 2, amount: '1750.00', vatAmount: '150.00' },
    ]);

    const recent = await as(app, finance, 'get', `/expenses?from=${addDays(today(), -1)}`);
    expect(recent.body).toMatchObject({ total: 2, totalAmount: '1750.00' });
    const telecom = await as(app, finance, 'get', '/expenses?payee=telecom&status=all');
    expect(telecom.body.expenses.map((e: { amount: string }) => e.amount)).toEqual(['99.00', '600.00']);
    expect(telecom.body.totalAmount).toBe('600.00');
    expect((await as(app, finance, 'get', '/expenses?payee=TT1')).body.total).toBe(1);
    expect((await as(app, finance, 'get', `/expenses?categoryId=${rentId}`)).body.totalAmount).toBe('15000.00');
    expect((await as(app, finance, 'get', '/expenses?status=voided')).body.total).toBe(1);
  });

  it('keep receipt photos, added by finance or the recorder', async () => {
    const shiftId = await openShift(cashier);
    expect(shiftId).toBeTruthy();
    const own = await record(cashier, { method: 'cash', fromDrawer: true, amount: '20' });
    const upload = (who: Signed, id: string) =>
      as(app, who, 'post', `/expenses/${id}/attachments?fileName=receipt.jpg`)
        .set('Content-Type', 'image/jpeg')
        .send(JPEG);
    const added = await upload(cashier, own.body.id);
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect((await upload(otherCashier, own.body.id)).status).toBe(404);
    expect((await upload(finance, own.body.id)).status).toBe(200);
    expect((await as(app, auditor, 'get', `/expenses/${own.body.id}`)).body.attachments).toEqual([added.body]);
    const file = await as(app, auditor, 'get', `/expenses/${own.body.id}/attachments/${added.body.id}`);
    expect([file.status, file.headers['content-type'], file.headers['cache-control']]).toEqual([
      200,
      'image/jpeg',
      'private, no-store',
    ]);
    expect(await auditOf('expense.attachment_added')).toEqual([
      {
        entity_id: own.body.id,
        data: expect.objectContaining({ attachmentId: added.body.id, mediaType: 'image/jpeg' }),
      },
    ]);
  });
});
