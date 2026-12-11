import { API_BASE_PATH, type ProductImportRow } from '@pms/shared';
import request from 'supertest';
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
let manager: Signed;
let managerId: string;
let cashier: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  managerId = await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const amoxil: ProductImportRow = {
  row: 2,
  brand_name: 'Amoxil',
  generic: 'Amoxicillin',
  atc_code: 'J01CA04',
  strength: '500 mg',
  dosage_form: 'Capsule',
  category: 'Medicine',
  manufacturer: 'Cadila Pharmaceuticals',
  country: 'India',
  product_class: 'rx',
  tax_category: 'exempt',
};
const panadol: ProductImportRow = {
  row: 3,
  internal_code: 'pan-500',
  brand_name: 'Panadol',
  generic: 'paracetamol',
  strength: '500',
  strength_unit: 'mg',
  dosage_form: 'ኪኒን',
  category: 'መድኃኒት',
  product_class: 'OTC',
};

const check = (rows: ProductImportRow[]) =>
  as(app, manager, 'post', '/imports/products/check').send({ fileName: 'products.csv', rows });
const count = async (table: 'product' | 'generic' | 'manufacturer') =>
  Number((await db.selectFrom(table).select(db.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);

describe('product import', () => {
  it('reports a dry run without writing anything', async () => {
    const res = await check([amoxil, panadol]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      rows: 2,
      rowsWithErrors: 0,
      rowsWithWarnings: 2,
      issues: [
        expect.objectContaining({ row: 2, column: 'generic', code: 'will_create', severity: 'warning' }),
        expect.objectContaining({
          row: 2,
          column: 'manufacturer',
          code: 'will_create',
          value: 'Cadila Pharmaceuticals',
        }),
        expect.objectContaining({ row: 3, column: 'generic', code: 'will_create', value: 'paracetamol' }),
      ],
      moreIssues: 0,
      toCreate: { generics: ['Amoxicillin', 'paracetamol'], manufacturers: ['Cadila Pharmaceuticals'] },
    });
    expect([await count('product'), await count('generic'), await count('manufacturer')]).toEqual([0, 0, 0]);
  });

  it('imports every row in one go, creating the confirmed generics and manufacturers, audited', async () => {
    const res = await as(app, manager, 'post', '/imports/products').send({
      fileName: 'products.csv',
      rows: [amoxil, panadol],
      create: { generics: ['AMOXICILLIN', 'Paracetamol'], manufacturers: ['Cadila Pharmaceuticals'] },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({ imported: 2, createdGenerics: 2, createdManufacturers: 1 });

    const list = await as(app, cashier, 'get', '/products?search=amox');
    const [product] = list.body.products;
    expect(product).toMatchObject({
      brandName: 'Amoxil',
      generic: { innName: 'Amoxicillin' },
      strengthValue: '500',
      strengthUnit: 'mg',
      dosageForm: { code: 'capsule' },
      category: { code: 'medicine' },
      manufacturer: { code: 'cadila_pharmaceuticals', nameEn: 'Cadila Pharmaceuticals' },
      country: { code: 'IN' },
      productClass: 'rx',
      taxCategory: 'exempt',
    });
    expect(product.internalCode).toMatch(/^P\d{6}$/);
    const generic = await db.selectFrom('generic').selectAll().where('inn_name', '=', 'Amoxicillin').executeTakeFirst();
    expect(generic?.atc_code).toBe('J01CA04');
    expect((await as(app, cashier, 'get', '/products?search=PAN-500')).body.exactMatch).toBeTruthy();

    const events = await db
      .selectFrom('audit_event')
      .select(['action', 'user_id', 'entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'product.imported')
      .orderBy('seq')
      .execute();
    expect(events).toEqual([
      {
        action: 'product.imported',
        user_id: managerId,
        entity_id: null,
        data: {
          fileName: 'products.csv',
          imported: 2,
          codes: [product.internalCode, 'PAN-500'],
          createdGenerics: ['Amoxicillin', 'paracetamol'],
          createdManufacturers: ['Cadila Pharmaceuticals'],
        },
      },
    ]);
  });

  it('imports nothing when a row has an error, and says why', async () => {
    const res = await as(app, manager, 'post', '/imports/products').send({
      rows: [amoxil, { ...panadol, product_class: 'sometimes' }],
      create: { generics: ['Amoxicillin', 'Paracetamol'], manufacturers: ['Cadila Pharmaceuticals'] },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IMPORT_NOT_VALID');
    const { report } = res.body.error.details;
    expect(report.rowsWithErrors).toBe(1);
    expect(report.issues[0]).toMatchObject({
      row: 3,
      column: 'product_class',
      code: 'invalid',
      value: 'sometimes',
      severity: 'error',
    });
    expect([await count('product'), await count('generic'), await count('manufacturer')]).toEqual([0, 0, 0]);
  });

  it('creates no generic or manufacturer that was not confirmed', async () => {
    const res = await as(app, manager, 'post', '/imports/products').send({ rows: [amoxil] });
    expect(res.status).toBe(422);
    expect(res.body.error.details.report.issues.map((issue: { column: string; code: string }) => issue.code)).toEqual([
      'not_found',
      'not_found',
    ]);
  });

  it('checks codes against the catalogue as it is at import time', async () => {
    await as(app, manager, 'post', '/imports/products').send({
      rows: [panadol],
      create: { generics: ['paracetamol'] },
    });
    const res = await check([panadol]);
    expect(res.body.issues).toEqual([
      expect.objectContaining({ column: 'internal_code', code: 'code_taken', value: 'PAN-500' }),
    ]);
    const again = await check([{ ...panadol, internal_code: undefined }]);
    expect(again.body.issues).toEqual([expect.objectContaining({ code: 'similar_product', value: 'PAN-500' })]);
  });

  it('needs catalog.manage, and reads no large body before the session is checked', async () => {
    expect((await as(app, cashier, 'post', '/imports/products/check').send({ rows: [amoxil] })).status).toBe(403);
    expect((await as(app, cashier, 'post', '/imports/products').send({ rows: [amoxil] })).status).toBe(403);
    const big = { rows: Array.from({ length: 6000 }, (_, i) => ({ ...panadol, row: i + 2, internal_code: `C-${i}` })) };
    expect(JSON.stringify(big).length).toBeGreaterThan(1024 * 1024);
    const anonymous = await request(app).post(`${API_BASE_PATH}/imports/products/check`).send(big);
    expect(anonymous.status).toBe(401);
    const res = await check(big.rows);
    expect(res.status).toBe(200);
    expect(res.body.rows).toBe(6000);
    expect((await as(app, manager, 'post', '/generics').send({ innName: 'x'.repeat(2_000_000) })).status).toBe(413);
  });
});
