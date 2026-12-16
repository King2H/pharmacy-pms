import type { PaymentMethod } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let finance: Signed;
let cashier: Signed;
let buyer: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage'] });
  buyer = await signIn(app, 'buyer');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const methods = async (who: Signed, query = '') =>
  (await as(app, who, 'get', `/payment-methods${query}`)).body.paymentMethods as PaymentMethod[];
const byCode = async (code: string) => (await methods(finance, '?status=all')).find((m) => m.code === code)!;

describe('payment methods', () => {
  it('starts with cash, telebirr, CBE Birr, bank transfer, cheque and credit, in counter order, for the counter', async () => {
    expect((await methods(cashier)).map((m) => [m.code, m.kind, m.requiresReference])).toEqual([
      ['CASH', 'cash', false],
      ['TELEBIRR', 'mobile_money', true],
      ['CBE-BIRR', 'mobile_money', true],
      ['BANK', 'bank_transfer', true],
      ['CHEQUE', 'cheque', true],
      ['CREDIT', 'credit', false],
    ]);
    expect((await methods(cashier, '?search=ቴሌ')).map((m) => m.code)).toEqual(['TELEBIRR']);
    expect((await methods(cashier, '?search=birr')).map((m) => m.code)).toEqual(['TELEBIRR', 'CBE-BIRR']);
  });

  it('adds a method, audited; a second cash or credit method, or a taken code or name, is refused', async () => {
    const card = await as(app, finance, 'post', '/payment-methods').send({
      code: 'card',
      nameEn: 'Card (POS terminal)',
      nameAm: 'ካርድ',
      kind: 'card',
      sortOrder: 50,
    });
    expect(card.status, JSON.stringify(card.body)).toBe(201);
    // A card payment needs its slip's reference unless finance says otherwise (#122).
    expect(card.body).toMatchObject({ code: 'CARD', kind: 'card', isActive: true, requiresReference: true });
    const audit = await db
      .selectFrom('audit_event')
      .select('entity_id')
      .where('seq', '>', mark)
      .where('action', '=', 'payment_method.created')
      .orderBy('seq')
      .execute();
    expect(audit).toEqual([{ entity_id: card.body.id }]);

    const refuse = async (body: Record<string, unknown>) =>
      (await as(app, finance, 'post', '/payment-methods').send({ nameEn: 'X', kind: 'card', code: 'XX', ...body })).body
        .error;
    expect(await refuse({ kind: 'cash', code: 'CASH2', nameEn: 'Petty cash' })).toMatchObject({
      code: 'ALREADY_EXISTS',
      details: { field: 'kind' },
    });
    expect(await refuse({ kind: 'credit', code: 'CR2', nameEn: 'Tab' })).toMatchObject({ details: { field: 'kind' } });
    expect(await refuse({ code: 'CARD' })).toMatchObject({ details: { field: 'code' } });
    expect(await refuse({ nameEn: 'TELEBIRR' })).toMatchObject({ details: { field: 'nameEn' } });
    expect(await refuse({ kind: 'cash', requiresReference: true })).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('renames, reorders and switches a method off, but never cash, and never changes code or kind', async () => {
    const telebirr = await byCode('TELEBIRR');
    const res = await as(app, finance, 'patch', `/payment-methods/${telebirr.id}`).send({
      nameEn: 'Telebirr',
      sortOrder: 5,
      isActive: false,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await methods(cashier)).map((m) => m.code)).not.toContain('TELEBIRR');
    expect((await methods(finance, '?status=inactive')).map((m) => m.code)).toEqual(['TELEBIRR']);

    const cash = await byCode('CASH');
    const off = await as(app, finance, 'patch', `/payment-methods/${cash.id}`).send({ isActive: false });
    expect(off.status).toBe(400);
    expect(off.body.error.details.issues[0].path).toEqual(['body', 'isActive']);
    const reference = await as(app, finance, 'patch', `/payment-methods/${cash.id}`).send({ requiresReference: true });
    expect(reference.status).toBe(400);
    const credit = await byCode('CREDIT');
    expect((await as(app, finance, 'patch', `/payment-methods/${credit.id}`).send({ isActive: false })).status).toBe(
      200,
    );

    // Even the database owner cannot change what documents read.
    expect(await pgErrorCode(sql`UPDATE payment_method SET kind = 'card' WHERE code = 'BANK'`.execute(owner.db))).toBe(
      '23001',
    );
    expect(await pgErrorCode(sql`DELETE FROM payment_method WHERE code = 'BANK'`.execute(db))).toBe('42501');
  });

  it('is read by the counter and finance, and changed by finance only', async () => {
    const bank = await byCode('BANK');
    expect((await as(app, buyer, 'get', '/payment-methods')).status).toBe(403);
    expect((await as(app, cashier, 'patch', `/payment-methods/${bank.id}`).send({ sortOrder: 1 })).status).toBe(403);
    expect(
      (await as(app, cashier, 'post', '/payment-methods').send({ code: 'X1', nameEn: 'X', kind: 'card' })).status,
    ).toBe(403);
  });
});
