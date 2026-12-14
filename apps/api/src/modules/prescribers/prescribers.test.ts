import type { Facility, Prescriber } from '@pms/shared';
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
let technician: Signed;
let auditor: Signed;
let cashier: Signed;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await addStaff(db, 'tech', { branchIds: [branchId], roles: ['technician'], qualification: 'druggist' });
  technician = await signIn(app, 'tech');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

const addFacility = async (body: object): Promise<Facility> => {
  const res = await as(app, technician, 'post', '/facilities').send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Facility;
};

describe('health facilities', () => {
  it('adds a facility, audited, its name unique in its town', async () => {
    const bethel = await addFacility({ name: 'Bethel Medium Clinic', kind: 'clinic', town: 'Addis Ababa' });
    expect(bethel).toEqual({
      id: expect.any(String),
      name: 'Bethel Medium Clinic',
      kind: 'clinic',
      town: 'Addis Ababa',
      phone: null,
      isActive: true,
    });
    expect(await auditOf('facility.created')).toEqual([{ entity_id: bethel.id, data: { facility: bethel } }]);

    const twice = await as(app, technician, 'post', '/facilities').send({
      name: 'bethel medium clinic',
      kind: 'clinic',
      town: 'addis ababa',
    });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'name' } });
    await addFacility({ name: 'Bethel Medium Clinic', kind: 'clinic', town: 'Adama' });

    const renamed = await as(app, technician, 'patch', `/facilities/${bethel.id}`).send({ town: 'Adama' });
    expect(renamed.status).toBe(409);
    const moved = await as(app, technician, 'patch', `/facilities/${bethel.id}`).send({ phone: '+251 11 551 7611' });
    expect(moved.body).toMatchObject({ phone: '+251 11 551 7611', town: 'Addis Ababa' });
    expect(
      (await as(app, technician, 'patch', `/facilities/${crypto.randomUUID()}`).send({ isActive: false })).status,
    ).toBe(404);
  });

  it('finds facilities by part of the name or town, best match first', async () => {
    await addFacility({ name: 'Yekatit 12 Hospital', kind: 'hospital', town: 'Addis Ababa' });
    await addFacility({ name: 'Adama Hospital', kind: 'hospital', town: 'Adama' });
    const closed = await addFacility({ name: 'Old Adama Clinic', kind: 'clinic', town: 'Adama' });
    await as(app, technician, 'patch', `/facilities/${closed.id}`).send({ isActive: false });

    const names = async (query: string) =>
      ((await as(app, auditor, 'get', `/facilities?${query}`)).body.facilities as Facility[]).map((f) => f.name);
    expect(await names('search=adama')).toEqual(['Adama Hospital']);
    expect(await names('search=adama&status=all')).toEqual(['Adama Hospital', 'Old Adama Clinic']);
    expect(await names('search=hospital addis')).toEqual(['Yekatit 12 Hospital']);
    expect(await names('search=hospital')).toEqual(['Adama Hospital', 'Yekatit 12 Hospital']);
    expect((await as(app, auditor, 'get', `/facilities/${closed.id}`)).body.isActive).toBe(false);
  });
});

describe('prescribers', () => {
  it('adds a prescriber at a facility, audited, one licence number per prescriber', async () => {
    const bethel = await addFacility({ name: 'Bethel Medium Clinic', kind: 'clinic', town: 'Addis Ababa' });
    const res = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'Dr. Hana Tesfaye',
      profession: 'physician',
      licenceNumber: 'md-01234',
      facilityId: bethel.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      fullName: 'Dr. Hana Tesfaye',
      profession: 'physician',
      licenceNumber: 'MD-01234',
      facility: { id: bethel.id, name: 'Bethel Medium Clinic', town: 'Addis Ababa' },
      phone: null,
      isActive: true,
    });
    expect(await auditOf('prescriber.created')).toHaveLength(1);

    const twice = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'H. Tesfaye',
      profession: 'physician',
      licenceNumber: 'MD-01234',
    });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toMatchObject({
      code: 'ALREADY_EXISTS',
      details: { field: 'licenceNumber', name: 'Dr. Hana Tesfaye' },
    });
    const noLicence = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'Sr. Meron',
      profession: 'nurse',
    });
    expect(noLicence.body).toMatchObject({ licenceNumber: null, facility: null });
  });

  it('links only an existing, active facility, but keeps one that was deactivated since', async () => {
    const bethel = await addFacility({ name: 'Bethel Medium Clinic', kind: 'clinic' });
    const { body: hana } = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'Dr. Hana Tesfaye',
      profession: 'physician',
      facilityId: bethel.id,
    });
    await as(app, technician, 'patch', `/facilities/${bethel.id}`).send({ isActive: false });

    const missing = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'X',
      profession: 'physician',
      facilityId: crypto.randomUUID(),
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'facilityId'],
      message: 'No such facility',
    });
    const inactive = await as(app, technician, 'post', '/prescribers').send({
      fullName: 'X',
      profession: 'physician',
      facilityId: bethel.id,
    });
    expect(inactive.body.error.details.issues[0].message).toBe('This facility is inactive');

    const kept = await as(app, technician, 'patch', `/prescribers/${hana.id}`).send({
      facilityId: bethel.id,
      phone: '0911 223344',
    });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    const left = await as(app, technician, 'patch', `/prescribers/${hana.id}`).send({ facilityId: null });
    expect(left.body.facility).toBe(null);
    const [, last] = await auditOf('prescriber.updated');
    expect(last?.data).toMatchObject({ before: { facility: { id: bethel.id } }, after: { facility: null } });
  });

  it("finds prescribers by part of their name, licence or facility's name", async () => {
    const bethel = await addFacility({ name: 'Bethel Medium Clinic', kind: 'clinic' });
    const add = (body: object) => as(app, technician, 'post', '/prescribers').send(body);
    await add({ fullName: 'Dr. Hana Tesfaye', profession: 'physician', licenceNumber: 'MD-1', facilityId: bethel.id });
    await add({ fullName: 'Dr. Abebe Hailu', profession: 'physician', licenceNumber: 'MD-2' });
    const { body: gone } = await add({ fullName: 'Dr. Hanna Bekele', profession: 'dentist' });
    await as(app, technician, 'patch', `/prescribers/${gone.id}`).send({ isActive: false });

    const names = async (query: string) => {
      const res = await as(app, auditor, 'get', `/prescribers?${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body.prescribers as Prescriber[]).map((p) => p.fullName);
    };
    expect(await names('search=bethel')).toEqual(['Dr. Hana Tesfaye']);
    expect(await names('search=md-2')).toEqual(['Dr. Abebe Hailu']);
    expect(await names('search=han&status=all')).toEqual(['Dr. Hana Tesfaye', 'Dr. Hanna Bekele']);
    expect(await names('search=hailu')).toEqual(['Dr. Abebe Hailu']);
    expect(await names('pageSize=1&page=2')).toEqual(['Dr. Hana Tesfaye']);
    expect((await as(app, auditor, 'get', `/prescribers/${gone.id}`)).body.profession).toBe('dentist');
    expect((await as(app, auditor, 'get', `/prescribers/${crypto.randomUUID()}`)).status).toBe(404);
  });

  it('lets an auditor read but not change, and keeps both from a cashier', async () => {
    expect((await as(app, auditor, 'post', '/facilities').send({ name: 'X', kind: 'clinic' })).status).toBe(403);
    expect((await as(app, auditor, 'post', '/prescribers').send({ fullName: 'X', profession: 'nurse' })).status).toBe(
      403,
    );
    expect((await as(app, cashier, 'get', '/prescribers')).status).toBe(403);
    expect((await as(app, cashier, 'get', '/facilities')).status).toBe(403);
  });

  it('never deletes a facility or a prescriber', async () => {
    const bethel = await addFacility({ name: 'Bethel', kind: 'clinic' });
    await expect(db.deleteFrom('health_facility').where('id', '=', bethel.id).execute()).rejects.toMatchObject({
      code: '42501',
    });
    await expect(db.deleteFrom('prescriber').execute()).rejects.toMatchObject({ code: '42501' });
  });
});
