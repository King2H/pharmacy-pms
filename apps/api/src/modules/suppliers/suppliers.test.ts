import type { SupplierImportRow } from '@pms/shared';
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
let buyer: Signed;
let buyerId: string;
let finance: Signed;
let cashier: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  buyerId = await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage'] });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const ethio = {
  name: 'Ethio Pharma Import',
  tin: '0012345678',
  licenceNo: 'EFDA/WS/0101',
  contactName: 'Almaz Bekele',
  phone: '+251 911 234567',
  email: 'sales@ethiopharma.et',
  address: 'Bole, Addis Ababa',
  paymentTermsDays: 30,
};

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['action', 'user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('suppliers', () => {
  it('adds a supplier with the next S00001 code, audited', async () => {
    const res = await as(app, buyer, 'post', '/suppliers').send(ethio);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), code: 'S00001', ...ethio, notes: null, isActive: true });
    expect((await as(app, buyer, 'post', '/suppliers').send({ name: 'Second' })).body).toMatchObject({
      code: 'S00002',
      tin: null,
      paymentTermsDays: 0,
    });
    expect(await auditOf('supplier.created')).toEqual([
      expect.objectContaining({ user_id: buyerId, entity_id: res.body.id, data: { supplier: res.body } }),
      expect.anything(),
    ]);
  });

  it('skips a series number someone typed in as their own code', async () => {
    await as(app, buyer, 'post', '/suppliers').send({ code: 's00001', name: 'Typed' });
    expect((await as(app, buyer, 'post', '/suppliers').send({ name: 'Next' })).body.code).toBe('S00002');
  });

  it('refuses a second supplier with the same name (any letter case), TIN or code', async () => {
    await as(app, buyer, 'post', '/suppliers').send({ ...ethio, code: 'EPI' });
    for (const [body, field] of [
      [{ name: 'ETHIO pharma import' }, 'name'],
      [{ name: 'Other', tin: ethio.tin }, 'tin'],
      [{ name: 'Other', code: 'epi' }, 'code'],
    ] as const) {
      const res = await as(app, buyer, 'post', '/suppliers').send(body);
      expect({ status: res.status, code: res.body.error?.code, field: res.body.error?.details?.field }).toEqual({
        status: 409,
        code: 'ALREADY_EXISTS',
        field,
      });
    }
  });

  it('refuses a TIN that is not ten digits', async () => {
    const res = await as(app, buyer, 'post', '/suppliers').send({ name: 'X', tin: '12345' });
    expect(res.status).toBe(400);
  });

  it('corrects and deactivates a supplier, audited with before and after; the code stays', async () => {
    const { body: created } = await as(app, buyer, 'post', '/suppliers').send(ethio);
    await as(app, buyer, 'post', '/suppliers').send({ name: 'Other', tin: '0099999999' });
    const res = await as(app, buyer, 'patch', `/suppliers/${created.id}`).send({
      paymentTermsDays: 45,
      email: '',
      isActive: false,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ ...created, paymentTermsDays: 45, email: null, isActive: false });
    expect((await auditOf('supplier.updated'))[0]?.data).toEqual({ before: created, after: res.body });

    const clash = await as(app, buyer, 'patch', `/suppliers/${created.id}`).send({ tin: '0099999999' });
    expect(clash.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'tin' } });
    expect((await as(app, buyer, 'patch', `/suppliers/${created.id}`).send({ name: created.name })).status).toBe(200);
    expect(
      (await as(app, buyer, 'patch', '/suppliers/0190a6a2-0000-7000-8000-000000000000').send({ name: 'X' })).status,
    ).toBe(404);
  });

  it('finds suppliers by part of the name, code or TIN; active ones by default, by name', async () => {
    await as(app, buyer, 'post', '/suppliers').send(ethio);
    const { body: old } = await as(app, buyer, 'post', '/suppliers').send({
      name: 'Abyssinia Medical',
      tin: '0055500000',
    });
    await as(app, buyer, 'post', '/suppliers').send({ name: 'Cadila Ethiopia' });
    await as(app, buyer, 'patch', `/suppliers/${old.id}`).send({ isActive: false });

    const names = async (query: string) =>
      ((await as(app, finance, 'get', `/suppliers${query}`)).body.suppliers as { name: string }[]).map((s) => s.name);
    expect(await names('')).toEqual(['Cadila Ethiopia', 'Ethio Pharma Import']);
    expect(await names('?status=all')).toEqual(['Abyssinia Medical', 'Cadila Ethiopia', 'Ethio Pharma Import']);
    expect(await names('?search=ethio')).toEqual(['Cadila Ethiopia', 'Ethio Pharma Import']);
    expect(await names('?search=pharma%20eth')).toEqual(['Ethio Pharma Import']);
    expect(await names('?search=23456')).toEqual(['Ethio Pharma Import']);
    expect(await names('?search=s00003')).toEqual(['Cadila Ethiopia']);
    expect(await names('?search=555&status=inactive')).toEqual(['Abyssinia Medical']);
    expect(await names('?search=%25')).toEqual([]);
    const page = await as(app, finance, 'get', '/suppliers?status=all&pageSize=1&page=2');
    expect({ total: page.body.total, names: page.body.suppliers.map((s: { name: string }) => s.name) }).toEqual({
      total: 3,
      names: ['Cadila Ethiopia'],
    });
    expect((await as(app, finance, 'get', `/suppliers/${old.id}`)).body.tin).toBe('0055500000');
  });

  it('is read by purchasing and finance only, and changed by purchasing only', async () => {
    expect((await as(app, cashier, 'get', '/suppliers')).status).toBe(403);
    expect((await as(app, finance, 'post', '/suppliers').send({ name: 'X' })).status).toBe(403);
    expect((await as(app, finance, 'post', '/imports/suppliers/check').send({ rows: [{ name: 'X' }] })).status).toBe(
      403,
    );
  });
});

describe('supplier import', () => {
  const rows: SupplierImportRow[] = [
    { row: 2, name: 'Ethio Pharma Import', tin: '0012 345 678', payment_terms_days: '30', phone: '0911 234567' },
    { row: 3, code: 'cad', name: 'Cadila Ethiopia', email: 'Info@Cadila.et' },
  ];

  it('reports a dry run without writing anything', async () => {
    const res = await as(app, buyer, 'post', '/imports/suppliers/check').send({ fileName: 'suppliers.csv', rows });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      rows: 2,
      rowsWithErrors: 0,
      rowsWithWarnings: 1,
      issues: [
        {
          row: 3,
          column: 'tin',
          severity: 'warning',
          code: 'no_tin',
          value: null,
          message: 'No TIN: needed for withholding and tax reports',
        },
      ],
      moreIssues: 0,
    });
    expect(await db.selectFrom('supplier').selectAll().execute()).toEqual([]);
  });

  it('imports every row in one go, with codes from the series where none is given, audited', async () => {
    await as(app, buyer, 'post', '/suppliers').send({ code: 'S00001', name: 'Typed in' });
    const res = await as(app, buyer, 'post', '/imports/suppliers').send({ fileName: 'suppliers.xlsx', rows });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({ imported: 2 });
    const list = await as(app, buyer, 'get', '/suppliers');
    expect(
      list.body.suppliers.map((s: { code: string; name: string; tin: string | null }) => [s.code, s.name, s.tin]),
    ).toEqual([
      ['CAD', 'Cadila Ethiopia', null],
      ['S00002', 'Ethio Pharma Import', '0012345678'],
      ['S00001', 'Typed in', null],
    ]);
    expect(await auditOf('supplier.imported')).toEqual([
      {
        action: 'supplier.imported',
        user_id: buyerId,
        entity_id: null,
        data: { fileName: 'suppliers.xlsx', imported: 2, codes: ['S00002', 'CAD'] },
      },
    ]);
  });

  it('imports nothing when a row has an error, answering the report', async () => {
    await as(app, buyer, 'post', '/suppliers').send({ name: 'Cadila ethiopia' });
    const res = await as(app, buyer, 'post', '/imports/suppliers').send({ rows });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_NOT_VALID');
    expect(res.body.error.details.report.issues[0]).toMatchObject({ row: 3, column: 'name', code: 'name_taken' });
    expect((await as(app, buyer, 'get', '/suppliers')).body.total).toBe(1);
  });
});
