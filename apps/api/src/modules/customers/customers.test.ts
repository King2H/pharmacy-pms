import type { Customer } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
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
let financeId: string;
let cashier: Signed;
let buyer: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  financeId = await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage'] });
  buyer = await signIn(app, 'buyer');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const clinic = {
  name: 'Bethel Medium Clinic',
  tin: '0098765432',
  contactName: 'Dr. Hana Tesfaye',
  phone: '+251 911 765432',
  address: 'Kirkos, Addis Ababa',
  creditLimit: '25000.00',
};

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('credit customers', () => {
  it('adds a customer with the next C00001 code and its credit limit, audited', async () => {
    const res = await as(app, finance, 'post', '/customers').send(clinic);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      code: 'C00001',
      ...clinic,
      notes: null,
      paymentTermsDays: 30,
      isActive: true,
    });
    const second = await as(app, finance, 'post', '/customers').send({ name: 'Mekdim NGO' });
    expect(second.body).toMatchObject({ code: 'C00002', creditLimit: '0.00', paymentTermsDays: 30, tin: null });
    const [created] = await auditOf('customer.created');
    expect(created).toMatchObject({ user_id: financeId, entity_id: res.body.id });
  });

  it('refuses the same name (any letter case), TIN or code, a TIN that is not ten digits and a negative limit', async () => {
    await as(app, finance, 'post', '/customers').send({ ...clinic, code: 'BETHEL' });
    const name = await as(app, finance, 'post', '/customers').send({ name: 'BETHEL medium clinic' });
    expect(name.status).toBe(409);
    expect(name.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'name' } });
    const tin = await as(app, finance, 'post', '/customers').send({ name: 'Other', tin: clinic.tin });
    expect(tin.body.error.details).toEqual({ field: 'tin' });
    const code = await as(app, finance, 'post', '/customers').send({ name: 'Other', code: 'bethel' });
    expect(code.body.error.details).toEqual({ field: 'code' });
    expect((await as(app, finance, 'post', '/customers').send({ name: 'Other', tin: '123' })).status).toBe(400);
    expect((await as(app, finance, 'post', '/customers').send({ name: 'Other', creditLimit: '-1' })).status).toBe(400);
    expect((await as(app, finance, 'post', '/customers').send({ name: 'Other', creditLimit: '1.234' })).status).toBe(
      400,
    );
  });

  it('changes the limit and deactivates a customer, audited with before and after; the code stays', async () => {
    const { id } = (await as(app, finance, 'post', '/customers').send(clinic)).body as Customer;
    const res = await as(app, finance, 'patch', `/customers/${id}`).send({
      creditLimit: '40000',
      paymentTermsDays: 60,
      isActive: false,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ code: 'C00001', creditLimit: '40000.00', paymentTermsDays: 60, isActive: false });
    const [updated] = await auditOf('customer.updated');
    expect(updated?.data).toMatchObject({
      before: { creditLimit: '25000.00', isActive: true },
      after: { creditLimit: '40000.00', isActive: false },
    });
    expect((await as(app, finance, 'patch', `/customers/${id}`).send({ code: 'NEW' })).status).toBe(400);
  });

  it('finds customers by part of the name, code, TIN or phone, a page at a time', async () => {
    await as(app, finance, 'post', '/customers').send(clinic);
    await as(app, finance, 'post', '/customers').send({ name: 'Mekdim NGO', phone: '0922 111222' });
    const idle = (await as(app, finance, 'post', '/customers').send({ name: 'Old Clinic' })).body as Customer;
    await as(app, finance, 'patch', `/customers/${idle.id}`).send({ isActive: false });

    const names = async (query: string) =>
      ((await as(app, cashier, 'get', `/customers?${query}`)).body.customers as Customer[]).map((c) => c.name);
    expect(await names('')).toEqual(['Bethel Medium Clinic', 'Mekdim NGO']);
    expect(await names('search=clinic')).toEqual(['Bethel Medium Clinic']);
    expect(await names('search=clinic&status=all')).toEqual(['Bethel Medium Clinic', 'Old Clinic']);
    expect(await names('search=0098765')).toEqual(['Bethel Medium Clinic']);
    expect(await names('search=111222')).toEqual(['Mekdim NGO']);
    expect(await names('search=C00002')).toEqual(['Mekdim NGO']);
    const page = await as(app, cashier, 'get', '/customers?pageSize=1&page=2');
    expect(page.body).toMatchObject({ total: 2, customers: [{ name: 'Mekdim NGO' }] });
  });

  it('is found by the counter and finance, and kept by finance only', async () => {
    const { id } = (await as(app, finance, 'post', '/customers').send(clinic)).body as Customer;
    expect((await as(app, cashier, 'get', `/customers/${id}`)).status).toBe(200);
    expect((await as(app, cashier, 'post', '/customers').send({ name: 'X' })).status).toBe(403);
    expect((await as(app, cashier, 'patch', `/customers/${id}`).send({ creditLimit: '1' })).status).toBe(403);
    expect((await as(app, buyer, 'get', '/customers')).status).toBe(403);
    expect((await as(app, finance, 'get', '/customers/01900000-0000-7000-8000-000000000009')).status).toBe(404);
  });
});
