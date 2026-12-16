import { addDays, businessDate, type ReferenceKind } from '@pms/shared';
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
let branchId: string;
let manager: Signed;
let managerId: string;
let cashier: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  managerId = await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'user_id', 'entity_type', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const TABLES = {
  'dosage-forms': 'dosage_form',
  routes: 'administration_route',
  categories: 'product_category',
  'therapeutic-classes': 'therapeutic_class',
  manufacturers: 'manufacturer',
  countries: 'country',
  'storage-conditions': 'storage_condition',
} as const satisfies Record<ReferenceKind, string>;

const ref = async (kind: ReferenceKind, code: string) =>
  (await db.selectFrom(TABLES[kind]).select('id').where('code', '=', code).executeTakeFirstOrThrow()).id;

async function addGeneric(innName: string, atcCode: string | null = null): Promise<string> {
  const res = await as(app, manager, 'post', '/generics').send({ innName, atcCode });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id;
}

async function amoxicillin(overrides: Record<string, unknown> = {}) {
  return {
    brandName: 'Amoxil',
    genericId: await addGeneric('Amoxicillin', 'J01CA04'),
    strengthValue: '500',
    strengthUnit: 'mg',
    dosageFormId: await ref('dosage-forms', 'capsule'),
    routeId: await ref('routes', 'oral'),
    categoryId: await ref('categories', 'medicine'),
    therapeuticClassId: await ref('therapeutic-classes', 'J'),
    countryId: await ref('countries', 'IN'),
    storageConditionId: await ref('storage-conditions', 'below_25c'),
    productClass: 'rx',
    taxCategory: 'exempt',
    efdaRegNo: 'EFDA/123/2024',
    ...overrides,
  };
}

describe('migration 0007', () => {
  it('lets the API delete neither products nor generics, and checks the rules between fields', async () => {
    expect(await pgErrorCode(db.deleteFrom('product').execute())).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('generic').execute())).toBe('42501');
    const categoryId = await ref('categories', 'medicine');
    const base = { internal_code: 'X1', brand_name: 'X', category_id: categoryId };
    expect(
      await pgErrorCode(
        db
          .insertInto('product')
          .values({ ...base, product_class: 'controlled' })
          .execute(),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        db
          .insertInto('product')
          .values({ ...base, product_class: 'otc', strength_value: '5' })
          .execute(),
      ),
    ).toBe('23514');
  });
});

describe('generics', () => {
  it('adds and lists by name; the INN name is unique in any letter case', async () => {
    const res = await as(app, manager, 'post', '/generics').send({
      innName: 'Paracetamol',
      atcCode: 'n02be01',
      notes: '',
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      innName: 'Paracetamol',
      atcCode: 'N02BE01',
      notes: null,
      isActive: true,
    });
    await addGeneric('Amoxicillin');
    const list = await as(app, cashier, 'get', '/generics');
    expect(list.body.map((g: { innName: string }) => g.innName)).toEqual(['Amoxicillin', 'Paracetamol']);

    const again = await as(app, manager, 'post', '/generics').send({ innName: 'PARACETAMOL' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'innName' } });
  });

  it('finds generics by part of the INN name or ATC code, best match first, within a limit (#96)', async () => {
    await as(app, manager, 'post', '/generics').send({ innName: 'Amoxicillin', atcCode: 'J01CA04' });
    await as(app, manager, 'post', '/generics').send({
      innName: 'Amoxicillin and clavulanic acid',
      atcCode: 'J01CR02',
    });
    await as(app, manager, 'post', '/generics').send({ innName: 'Clavulanic acid' });
    const old = await as(app, manager, 'post', '/generics').send({ innName: 'Ampicillin', atcCode: 'J01CA01' });
    await as(app, manager, 'patch', `/generics/${old.body.id}`).send({ isActive: false });
    const names = async (query: string) =>
      (await as(app, cashier, 'get', `/generics?${query}`)).body.map((g: { innName: string }) => g.innName);

    expect(await names('search=clav')).toEqual(['Clavulanic acid', 'Amoxicillin and clavulanic acid']);
    expect(await names('search=j01ca')).toEqual(['Amoxicillin', 'Ampicillin']);
    expect(await names('search=j01ca&status=active')).toEqual(['Amoxicillin']);
    expect(await names('search=amox%20acid')).toEqual(['Amoxicillin and clavulanic acid']);
    expect(await names('search=cillin&limit=1')).toEqual(['Amoxicillin']);
    expect(await names('search=_')).toEqual([]);
    expect((await as(app, cashier, 'get', '/generics?status=gone')).status).toBe(400);
  });

  it('corrects and deactivates, audited; a rename onto another name answers ALREADY_EXISTS', async () => {
    const id = await addGeneric('Paracetamol');
    await addGeneric('Ibuprofen');
    const res = await as(app, manager, 'patch', `/generics/${id}`).send({ atcCode: 'N02BE01', isActive: false });
    expect(res.body).toMatchObject({ atcCode: 'N02BE01', isActive: false });
    const clash = await as(app, manager, 'patch', `/generics/${id}`).send({ innName: 'ibuprofen' });
    expect(clash.status).toBe(409);
    expect((await as(app, manager, 'patch', `/generics/${id}`).send({ innName: 'paracetamol' })).status).toBe(200);
    const events = await recorded();
    expect(events.map((e) => [e.action, e.entity_id])).toEqual([
      ['generic.created', id],
      ['generic.created', expect.any(String)],
      ['generic.updated', id],
      ['generic.updated', id],
    ]);
    expect(events[2]?.data).toMatchObject({ before: { atcCode: null }, after: { atcCode: 'N02BE01' } });
  });

  it('refuses a malformed ATC code and an unknown generic', async () => {
    expect((await as(app, manager, 'post', '/generics').send({ innName: 'X', atcCode: 'J1' })).status).toBe(400);
    const res = await as(app, manager, 'patch', `/generics/${crypto.randomUUID()}`).send({ isActive: false });
    expect(res.status).toBe(404);
  });
});

describe('POST /products', () => {
  it('adds a product with the next internal code, its names resolved, and audits it', async () => {
    const body = await amoxicillin();
    const res = await as(app, manager, 'post', '/products').send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      internalCode: 'P000001',
      brandName: 'Amoxil',
      generic: { id: body.genericId, innName: 'Amoxicillin' },
      strengthValue: '500',
      strengthUnit: 'mg',
      strengthText: null,
      dosageForm: { id: body.dosageFormId, code: 'capsule', nameEn: 'Capsule', nameAm: 'ካፕሱል' },
      category: { code: 'medicine' },
      country: { code: 'IN' },
      manufacturer: null,
      productClass: 'rx',
      controlledSchedule: null,
      taxCategory: 'exempt',
      efdaRegNo: 'EFDA/123/2024',
      isActive: true,
    });
    const stored = await db
      .selectFrom('product')
      .select(['created_by', 'updated_by'])
      .where('id', '=', res.body.id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ created_by: managerId, updated_by: managerId });
    const events = await recorded();
    expect(events.at(-1)).toEqual({
      action: 'product.created',
      user_id: managerId,
      entity_type: 'product',
      entity_id: res.body.id,
      data: { product: res.body },
    });
  });

  it('keeps a given internal code, refuses a duplicate, and skips it when numbering', async () => {
    const categoryId = await ref('categories', 'medicine');
    const own = await as(app, manager, 'post', '/products').send({
      internalCode: 'p000001',
      brandName: 'Panadol',
      categoryId,
      productClass: 'otc',
    });
    expect(own.body.internalCode).toBe('P000001');
    const next = await as(app, manager, 'post', '/products').send({
      brandName: 'Gauze',
      categoryId: await ref('categories', 'medical_supply'),
      productClass: 'otc',
    });
    expect(next.body).toMatchObject({ internalCode: 'P000002', taxCategory: 'standard', generic: null });
    const dup = await as(app, manager, 'post', '/products').send({
      internalCode: 'P000002',
      brandName: 'Other',
      categoryId,
      productClass: 'otc',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'internalCode' } });
  });

  it('takes a combination strength as text, and a controlled medicine only with its schedule', async () => {
    const categoryId = await ref('categories', 'medicine');
    const combo = await as(app, manager, 'post', '/products').send({
      brandName: 'Augmentin',
      strengthText: 'Amoxicillin 875 mg + clavulanic acid 125 mg',
      categoryId,
      productClass: 'rx',
    });
    expect(combo.body).toMatchObject({ strengthValue: null, strengthText: expect.stringContaining('875 mg') });

    const issues = async (body: Record<string, unknown>) =>
      (await as(app, manager, 'post', '/products').send({ brandName: 'X', categoryId, ...body })).body.error?.details
        ?.issues;
    expect(await issues({ productClass: 'controlled' })).toEqual([
      expect.objectContaining({ path: ['body', 'controlledSchedule'] }),
    ]);
    expect(await issues({ productClass: 'otc', controlledSchedule: 'narcotic' })).toEqual([
      expect.objectContaining({ path: ['body', 'controlledSchedule'] }),
    ]);
    expect(await issues({ productClass: 'otc', strengthValue: '5' })).toEqual([
      expect.objectContaining({ path: ['body', 'strengthUnit'] }),
    ]);
    expect(await issues({ productClass: 'otc', strengthValue: '5', strengthUnit: 'mg', strengthText: '5 mg' })).toEqual(
      [expect.objectContaining({ path: ['body', 'strengthText'] })],
    );
    const morphine = await as(app, manager, 'post', '/products').send({
      brandName: 'Morphine',
      categoryId,
      productClass: 'controlled',
      controlledSchedule: 'narcotic',
      strengthValue: '10.50',
      strengthUnit: 'mg/mL',
    });
    expect(morphine.body).toMatchObject({ controlledSchedule: 'narcotic', strengthValue: '10.5' });
  });

  it('refuses a reference that does not exist or is inactive', async () => {
    const formId = await ref('dosage-forms', 'tablet');
    await as(app, manager, 'patch', `/reference/dosage-forms/${formId}`).send({ isActive: false });
    const genericId = await addGeneric('Old');
    await as(app, manager, 'patch', `/generics/${genericId}`).send({ isActive: false });
    const res = await as(app, manager, 'post', '/products').send({
      brandName: 'X',
      categoryId: await ref('categories', 'medicine'),
      productClass: 'otc',
      dosageFormId: formId,
      genericId,
      manufacturerId: crypto.randomUUID(),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues).toEqual([
      { path: ['body', 'genericId'], message: 'This entry is inactive', code: 'custom' },
      { path: ['body', 'dosageFormId'], message: 'This entry is inactive', code: 'custom' },
      { path: ['body', 'manufacturerId'], message: 'No such entry', code: 'custom' },
    ]);
  });

  it('is refused without catalog.manage', async () => {
    const res = await as(app, cashier, 'post', '/products').send(await amoxicillin());
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'catalog.manage' } });
  });
});

describe('PATCH /products/{id}', () => {
  it('changes attributes and deactivates, audited with before and after; the code and tax category stay', async () => {
    const created = (await as(app, manager, 'post', '/products').send(await amoxicillin())).body;
    const res = await as(app, manager, 'patch', `/products/${created.id}`).send({
      brandName: 'Amoxil Forte',
      taxCategory: 'standard',
      isActive: false,
      internalCode: 'NEW',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      internalCode: 'P000001',
      brandName: 'Amoxil Forte',
      taxCategory: 'exempt',
      isActive: false,
    });
    const event = (await recorded()).at(-1);
    expect(event).toMatchObject({
      action: 'product.updated',
      entity_id: created.id,
      data: {
        internalCode: 'P000001',
        before: { brandName: 'Amoxil', taxCategory: 'exempt', isActive: true },
        after: { brandName: 'Amoxil Forte', taxCategory: 'exempt', isActive: false },
      },
    });
  });

  it('checks the rules on the product as it would be stored', async () => {
    const created = (await as(app, manager, 'post', '/products').send(await amoxicillin())).body;
    const toControlled = await as(app, manager, 'patch', `/products/${created.id}`).send({
      productClass: 'controlled',
    });
    expect(toControlled.body.error.details.issues).toEqual([
      expect.objectContaining({ path: ['body', 'controlledSchedule'] }),
    ]);
    const text = await as(app, manager, 'patch', `/products/${created.id}`).send({ strengthText: '500 mg + 5 mg' });
    expect(text.body.error.details.issues).toEqual([expect.objectContaining({ path: ['body', 'strengthText'] })]);
    const both = await as(app, manager, 'patch', `/products/${created.id}`).send({
      strengthValue: null,
      strengthUnit: null,
      strengthText: '500 mg + 5 mg',
    });
    expect(both.body).toMatchObject({ strengthValue: null, strengthUnit: null, strengthText: '500 mg + 5 mg' });
  });

  it('keeps a reference whose entry was deactivated since, but refuses switching to an inactive one', async () => {
    const body = await amoxicillin();
    const created = (await as(app, manager, 'post', '/products').send(body)).body;
    await as(app, manager, 'patch', `/reference/countries/${body.countryId}`).send({ isActive: false });
    const keep = await as(app, manager, 'patch', `/products/${created.id}`).send({
      countryId: body.countryId,
      brandName: 'Amoxil 2',
    });
    expect(keep.status).toBe(200);
    const kenya = await ref('countries', 'KE');
    await as(app, manager, 'patch', `/reference/countries/${kenya}`).send({ isActive: false });
    const change = await as(app, manager, 'patch', `/products/${created.id}`).send({ countryId: kenya });
    expect(change.body.error.details.issues).toEqual([
      expect.objectContaining({ path: ['body', 'countryId'], message: 'This entry is inactive' }),
    ]);
  });

  it('answers NOT_FOUND for no such product', async () => {
    const res = await as(app, manager, 'patch', `/products/${crypto.randomUUID()}`).send({ isActive: false });
    expect(res.status).toBe(404);
  });
});

describe('GET /products', () => {
  beforeEach(async () => {
    const medicine = await ref('categories', 'medicine');
    const supply = await ref('categories', 'medical_supply');
    const paracetamol = await addGeneric('Paracetamol');
    const add = (body: Record<string, unknown>) => as(app, manager, 'post', '/products').send(body);
    await add({ brandName: 'Panadol', genericId: paracetamol, categoryId: medicine, productClass: 'otc' });
    await add({ brandName: 'Efferalgan', genericId: paracetamol, categoryId: medicine, productClass: 'otc' });
    await add({ brandName: 'Gauze 10%_x', categoryId: supply, productClass: 'otc', efdaRegNo: 'EFDA-77' });
    const pethidine = await add({
      brandName: 'Pethidine',
      categoryId: medicine,
      productClass: 'controlled',
      controlledSchedule: 'narcotic',
    });
    await as(app, manager, 'patch', `/products/${pethidine.body.id}`).send({ isActive: false });
  });

  const names = async (query: string) => {
    const res = await as(app, cashier, 'get', `/products${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { names: res.body.products.map((p: { brandName: string }) => p.brandName), total: res.body.total };
  };

  it('lists active products by brand name to every signed-in user', async () => {
    expect(await names('')).toEqual({ names: ['Efferalgan', 'Gauze 10%_x', 'Panadol'], total: 3 });
    expect(await names('?status=all')).toMatchObject({ total: 4 });
    expect(await names('?status=inactive')).toEqual({ names: ['Pethidine'], total: 1 });
  });

  it('searches brand, generic, internal code and EFDA number, taking % and _ literally', async () => {
    expect((await names('?search=paracet')).names).toEqual(['Efferalgan', 'Panadol']);
    expect((await names('?search=pana')).names).toEqual(['Panadol']);
    expect((await names('?search=p000001')).names).toEqual(['Panadol']);
    expect((await names('?search=efda-77')).names).toEqual(['Gauze 10%_x']);
    expect((await names('?search=0%25_')).names).toEqual(['Gauze 10%_x']);
    expect((await names('?search=%25')).names).toEqual(['Gauze 10%_x']);
  });

  it('filters by category and class, and pages', async () => {
    const supply = await ref('categories', 'medical_supply');
    expect((await names(`?categoryId=${supply}`)).names).toEqual(['Gauze 10%_x']);
    expect((await names('?productClass=controlled&status=all')).names).toEqual(['Pethidine']);
    expect(await names('?pageSize=2&page=2')).toEqual({ names: ['Panadol'], total: 3 });
  });

  it('answers one product by id, or NOT_FOUND', async () => {
    const { products } = (await as(app, cashier, 'get', '/products?search=panadol')).body;
    const one = await as(app, cashier, 'get', `/products/${products[0].id}`);
    expect(one.body).toEqual(products[0]);
    expect((await as(app, cashier, 'get', `/products/${crypto.randomUUID()}`)).status).toBe(404);
  });
});

describe('/products/{id}/tax-categories (#129)', () => {
  const today = () => businessDate(new Date());

  it('keeps the category from creation and schedules a change from a later day, audited', async () => {
    const created = (await as(app, manager, 'post', '/products').send(await amoxicillin())).body;
    const path = `/products/${created.id}/tax-categories`;
    const first = await as(app, cashier, 'get', path);
    expect(first.body).toMatchObject({
      today: today(),
      category: 'exempt',
      changes: [{ category: 'exempt', effectiveFrom: '2000-01-01', status: 'in_force', reason: null }],
    });

    const tomorrow = addDays(today(), 1);
    const res = await as(app, manager, 'post', path).send({
      category: 'standard',
      effectiveFrom: tomorrow,
      reason: 'No longer on the exempt list',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.category).toBe('exempt');
    expect(res.body.changes.map((c: { category: string; status: string }) => [c.category, c.status])).toEqual([
      ['standard', 'scheduled'],
      ['exempt', 'in_force'],
    ]);
    expect((await as(app, cashier, 'get', `/products/${created.id}`)).body.taxCategory).toBe('exempt');
    expect((await recorded()).at(-1)).toMatchObject({
      action: 'product.tax_category_scheduled',
      entity_id: created.id,
      data: { category: 'standard', effectiveFrom: tomorrow, reason: 'No longer on the exempt list' },
    });

    const again = await as(app, manager, 'post', path).send({
      category: 'zero_rated',
      effectiveFrom: tomorrow,
      reason: 'Second thoughts',
    });
    expect(again.body.error).toMatchObject({ code: 'TAX_CHANGE_EXISTS', details: { effectiveFrom: tomorrow } });

    const scheduled = res.body.changes[0].id as string;
    const withdrawn = await as(app, manager, 'delete', `${path}/${scheduled}`);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.changes).toHaveLength(1);
    expect((await recorded()).at(-1)).toMatchObject({ action: 'product.tax_category_withdrawn' });
  });

  it('refuses a change from today or earlier, and never withdraws one in force', async () => {
    const created = (await as(app, manager, 'post', '/products').send(await amoxicillin())).body;
    const path = `/products/${created.id}/tax-categories`;
    const res = await as(app, manager, 'post', path).send({
      category: 'standard',
      effectiveFrom: today(),
      reason: 'Too soon',
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'TAX_CHANGE_DATE',
      details: { reason: 'past', earliest: addDays(today(), 1) },
    });
    const first = (await as(app, cashier, 'get', path)).body.changes[0].id as string;
    expect((await as(app, manager, 'delete', `${path}/${first}`)).body.error.code).toBe('TAX_CHANGE_STARTED');
    // The database refuses it too.
    expect(await pgErrorCode(owner.db.deleteFrom('product_tax_category').where('id', '=', first).execute())).toBe(
      '23001',
    );
    expect((await as(app, cashier, 'post', path).send({})).body.error.code).toBe('FORBIDDEN');
    expect((await as(app, cashier, 'get', `/products/${branchId}/tax-categories`)).status).toBe(404);
  });
});
