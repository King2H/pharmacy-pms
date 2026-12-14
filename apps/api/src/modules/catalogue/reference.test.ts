import { REFERENCE_KIND_CODES, REFERENCE_KINDS } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import {
  openTestDatabases,
  pgErrorCode,
  referenceSeed,
  resetBusinessData,
  setupRequest,
} from '../../tests/fixtures.js';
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
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  managerId = await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'user_id', 'entity_type', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

describe('migration 0006 seed', () => {
  it('has a table for every kind, with Ethiopia among the countries and no manufacturers', () => {
    expect(Object.keys(referenceSeed).sort()).toEqual(REFERENCE_KIND_CODES.map((k) => REFERENCE_KINDS[k].table).sort());
    expect(referenceSeed.country?.seed).toContainEqual(['ET', 'Ethiopia', 'ኢትዮጵያ']);
    expect(referenceSeed.manufacturer?.seed).toEqual([]);
  });

  it('seeds codes that pass the shared code rule of their kind', () => {
    for (const kind of REFERENCE_KIND_CODES) {
      for (const [code] of referenceSeed[REFERENCE_KINDS[kind].table]?.seed ?? []) {
        expect(REFERENCE_KINDS[kind].code.pattern.test(code), `${kind} ${code}`).toBe(true);
      }
    }
  });

  it('lets the API neither delete entries nor store a code that breaks the rule', async () => {
    expect(await pgErrorCode(db.deleteFrom('dosage_form').execute())).toBe('42501');
    expect(
      await pgErrorCode(db.insertInto('country').values({ code: 'eth', name_en: 'X', name_am: 'X' }).execute()),
    ).toBe('23514');
    expect(
      await pgErrorCode(db.insertInto('dosage_form').values({ code: 'blank', name_en: ' ', name_am: 'X' }).execute()),
    ).toBe('23514');
  });
});

describe('GET /reference/{kind}', () => {
  it('lists every kind, by English name', async () => {
    for (const kind of REFERENCE_KIND_CODES) {
      const res = await as(app, manager, 'get', `/reference/${kind}`);
      expect(res.status, kind).toBe(200);
      const seed = referenceSeed[REFERENCE_KINDS[kind].table]?.seed ?? [];
      expect(res.body).toHaveLength(seed.length);
      const names = res.body.map((e: { nameEn: string }) => e.nameEn);
      expect(names).toEqual([...names].sort((a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    const forms = await as(app, manager, 'get', '/reference/dosage-forms');
    expect(forms.body).toContainEqual({
      id: expect.any(String),
      code: 'tablet',
      nameEn: 'Tablet',
      nameAm: 'ኪኒን',
      isActive: true,
    });
  });

  it('finds entries by part of the code or either name, best match first, within a limit (#96)', async () => {
    const add = async (code: string, nameEn: string, nameAm: string) =>
      (await as(app, manager, 'post', '/reference/manufacturers').send({ code, nameEn, nameAm })).body.id as string;
    await add('epharm', 'Ethiopian Pharmaceutical Manufacturing', 'የኢትዮጵያ መድኃኒት ፋብሪካ');
    await add('addis_pharma', 'Addis Pharmaceutical Factory', 'አዲስ መድኃኒት ፋብሪካ');
    await add('cadila', 'Cadila Pharmaceuticals', 'ካዲላ');
    const old = await add('pharmacure', 'Pharmacure', 'ፋርማኪዩር');
    await as(app, manager, 'patch', `/reference/manufacturers/${old}`).send({ isActive: false });
    const codes = async (query: string) =>
      (await as(app, manager, 'get', `/reference/manufacturers?${query}`)).body.map((e: { code: string }) => e.code);

    // Every word must match somewhere; a name starting with the first word comes first.
    expect(await codes('search=pharm')).toEqual(['pharmacure', 'addis_pharma', 'cadila', 'epharm']);
    expect(await codes('search=pharm&status=active')).toEqual(['addis_pharma', 'cadila', 'epharm']);
    expect(await codes('search=pharm%20addis')).toEqual(['addis_pharma']);
    expect(await codes(`search=${encodeURIComponent('ካዲ')}`)).toEqual(['cadila']);
    expect(await codes('search=CADILA')).toEqual(['cadila']);
    expect(await codes('search=50%25')).toEqual([]);
    expect(await codes('search=pharm&limit=2')).toEqual(['pharmacure', 'addis_pharma']);
    expect(await codes('status=inactive')).toEqual(['pharmacure']);
    expect((await as(app, manager, 'get', '/reference/manufacturers?limit=51')).status).toBe(400);
  });

  it('reads one entry by id, and NOT_FOUND for an entry of another list', async () => {
    const tablet = (await as(app, manager, 'get', '/reference/dosage-forms?search=tablet&limit=1')).body[0];
    expect(tablet.code).toBe('tablet');
    const one = await as(app, manager, 'get', `/reference/dosage-forms/${tablet.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(tablet);
    const other = await as(app, manager, 'get', `/reference/routes/${tablet.id}`);
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('NOT_FOUND');
  });

  it('refuses an unknown kind', async () => {
    const res = await as(app, manager, 'get', '/reference/role');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('POST /reference/{kind}', () => {
  it('adds an entry, records who and audits it; a duplicate code answers ALREADY_EXISTS', async () => {
    const body = { code: 'cipla', nameEn: 'Cipla', nameAm: 'ሲፕላ' };
    const res = await as(app, manager, 'post', '/reference/manufacturers').send(body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), ...body, isActive: true });
    const stored = await db
      .selectFrom('manufacturer')
      .select(['created_by', 'updated_by'])
      .where('id', '=', res.body.id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ created_by: managerId, updated_by: managerId });

    const again = await as(app, manager, 'post', '/reference/manufacturers').send({ ...body, nameEn: 'Other' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'code' } });

    expect(await recorded()).toEqual([
      {
        action: 'reference.created',
        user_id: managerId,
        entity_type: 'manufacturer',
        entity_id: res.body.id,
        data: { kind: 'manufacturers', entry: res.body },
      },
    ]);
  });

  it('allows the same code in different lists', async () => {
    const res = await as(app, manager, 'post', '/reference/manufacturers').send({
      code: 'tablet',
      nameEn: 'Tablet Pharma',
      nameAm: 'ታብሌት ፋርማ',
    });
    expect(res.status).toBe(201);
  });

  it("checks the code against its kind's rule", async () => {
    const country = await as(app, manager, 'post', '/reference/countries').send({
      code: 'kenya',
      nameEn: 'Kenya',
      nameAm: 'ኬንያ',
    });
    expect(country.status).toBe(400);
    expect(country.body.error.details.issues).toEqual([
      { path: ['body', 'code'], message: REFERENCE_KINDS.countries.code.hint, code: 'invalid_format' },
    ]);
    const atc = await as(app, manager, 'post', '/reference/therapeutic-classes').send({
      code: 'J01',
      nameEn: 'Antibacterials for systemic use',
      nameAm: 'የባክቴሪያ መድኃኒቶች',
    });
    expect(atc.status).toBe(201);
  });

  it('refuses blank names', async () => {
    const res = await as(app, manager, 'post', '/reference/routes').send({ code: 'buccal', nameEn: ' ', nameAm: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues.map((i: { path: string[] }) => i.path.join('.'))).toEqual([
      'body.nameEn',
      'body.nameAm',
    ]);
  });
});

describe('PATCH /reference/{kind}/{id}', () => {
  const tabletId = async () =>
    (await db.selectFrom('dosage_form').select('id').where('code', '=', 'tablet').executeTakeFirstOrThrow()).id;

  it('renames and deactivates; the code stays and the change is audited', async () => {
    const id = await tabletId();
    const res = await as(app, manager, 'patch', `/reference/dosage-forms/${id}`).send({
      nameAm: 'ታብሌት',
      isActive: false,
      code: 'pill',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, code: 'tablet', nameEn: 'Tablet', nameAm: 'ታብሌት', isActive: false });
    const events = await recorded();
    expect(events).toEqual([
      {
        action: 'reference.updated',
        user_id: managerId,
        entity_type: 'dosage_form',
        entity_id: id,
        data: {
          kind: 'dosage-forms',
          before: { id, code: 'tablet', nameEn: 'Tablet', nameAm: 'ኪኒን', isActive: true },
          after: res.body,
        },
      },
    ]);
  });

  it('answers NOT_FOUND for an entry of another list or none', async () => {
    const id = await tabletId();
    const res = await as(app, manager, 'patch', `/reference/routes/${id}`).send({ isActive: false });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('needs at least one change', async () => {
    const res = await as(app, manager, 'patch', `/reference/dosage-forms/${await tabletId()}`).send({});
    expect(res.status).toBe(400);
  });
});

describe('permission', () => {
  it('lets every signed-in user read the lists, and only catalog.manage change them', async () => {
    await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
    const cashier = await signIn(app, 'cashier');
    expect((await as(app, cashier, 'get', '/reference/dosage-forms')).status).toBe(200);
    const res = await as(app, cashier, 'post', '/reference/manufacturers').send({
      code: 'cipla',
      nameEn: 'Cipla',
      nameAm: 'ሲፕላ',
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'catalog.manage' } });
  });
});
