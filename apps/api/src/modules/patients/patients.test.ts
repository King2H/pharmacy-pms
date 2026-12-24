import { ageOn, businessDate, type Patient } from '@pms/shared';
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

const today = () => businessDate(new Date());

const register = (body: object) => as(app, technician, 'post', '/patients').send(body);

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('patients', () => {
  it('registers a patient with only a name, sex and age (G20), numbered P000001, the birth date estimated', async () => {
    const res = await register({ fullName: 'Abebe Kebede', sex: 'male', ageYears: 40 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      code: 'P000001',
      fullName: 'Abebe Kebede',
      sex: 'male',
      birthDate: expect.any(String),
      birthDateEstimated: true,
      phone: null,
      idType: null,
      idNumber: null,
      address: null,
      allergyRecord: { status: 'not_recorded', changedAt: null, changedBy: null, entries: [] },
      earlierAllergyNotes: null,
      notes: null,
      isActive: true,
    });
    expect(ageOn((res.body as Patient).birthDate, today())).toBe(40);

    const second = await register({
      fullName: 'Almaz Tesfaye',
      sex: 'female',
      birthDate: '1990-05-01',
      phone: '+251 911 234567',
      idType: 'kebele_id',
      idNumber: 'ab-1234',
    });
    expect(second.body).toMatchObject({
      code: 'P000002',
      birthDate: '1990-05-01',
      birthDateEstimated: false,
      idNumber: 'AB-1234',
    });
  });

  it('records who and which fields in the audit trail, never the patient details', async () => {
    const { body: patient } = await register({ fullName: 'Abebe Kebede', sex: 'male', ageYears: 40 });
    const res = await as(app, technician, 'patch', `/patients/${patient.id}`).send({
      address: 'Bole, Addis Ababa',
      phone: '0911 000000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ address: 'Bole, Addis Ababa', phone: '0911 000000', code: 'P000001' });
    expect(await auditOf('patient.created')).toEqual([{ entity_id: patient.id, data: { code: 'P000001' } }]);
    const [updated] = await auditOf('patient.updated');
    expect(updated?.data).toEqual({ code: 'P000001', changed: ['phone', 'address'] });
    expect(JSON.stringify(updated)).not.toContain('Bole');
  });

  it('refuses a birth date in the future and a second patient with the same ID document', async () => {
    const future = await register({ fullName: 'X', sex: 'male', birthDate: '2999-01-01' });
    expect(future.status).toBe(400);
    expect(future.body.error.code).toBe('VALIDATION_FAILED');

    await register({ fullName: 'Almaz', sex: 'female', ageYears: 30, idType: 'passport', idNumber: 'EP123' });
    const twice = await register({
      fullName: 'A. T.',
      sex: 'female',
      ageYears: 30,
      idType: 'passport',
      idNumber: 'ep123',
    });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'idNumber', code: 'P000001' } });
    const otherKind = await register({
      fullName: 'B',
      sex: 'male',
      ageYears: 3,
      idType: 'kebele_id',
      idNumber: 'EP123',
    });
    expect(otherKind.status).toBe(201);
    const moved = await as(app, technician, 'patch', `/patients/${otherKind.body.id}`).send({
      idType: 'passport',
      idNumber: 'EP123',
    });
    expect(moved.status).toBe(409);
  });

  it('changes the age into a new estimate, or a known birth date, and deactivates, keeping the number', async () => {
    const { body: patient } = await register({ fullName: 'Abebe', sex: 'male', ageYears: 40 });
    const known = await as(app, technician, 'patch', `/patients/${patient.id}`).send({ birthDate: '1985-03-02' });
    expect(known.body).toMatchObject({ birthDate: '1985-03-02', birthDateEstimated: false });
    const aged = await as(app, technician, 'patch', `/patients/${patient.id}`).send({ ageYears: 7, isActive: false });
    expect(aged.body).toMatchObject({ birthDateEstimated: true, isActive: false, code: 'P000001' });
    expect(ageOn(aged.body.birthDate, today())).toBe(7);
    const missing = await as(app, technician, 'patch', '/patients/00000000-0000-7000-8000-000000000000').send({
      notes: 'x',
    });
    expect(missing.status).toBe(404);
  });

  it('finds patients by any part of the name, number, phone or ID number, best match first', async () => {
    await register({ fullName: 'Tigist Abebe', sex: 'female', ageYears: 22, phone: '+251 922 111222' });
    await register({ fullName: 'Abebe Kebede', sex: 'male', ageYears: 40, idType: 'passport', idNumber: 'EP777' });
    const inactive = await register({ fullName: 'Abebech Tadesse', sex: 'female', ageYears: 50 });
    await as(app, technician, 'patch', `/patients/${inactive.body.id}`).send({ isActive: false });

    const find = async (query: string) => {
      const res = await as(app, auditor, 'get', `/patients?${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return { names: (res.body.patients as Patient[]).map((p) => p.fullName), total: res.body.total as number };
    };
    expect(await find('search=abebe')).toEqual({ names: ['Abebe Kebede', 'Tigist Abebe'], total: 2 });
    expect(await find('search=abebe&status=all')).toEqual({
      names: ['Abebe Kebede', 'Abebech Tadesse', 'Tigist Abebe'],
      total: 3,
    });
    expect((await find('search=922 111')).names).toEqual(['Tigist Abebe']);
    expect((await find('search=ep777')).names).toEqual(['Abebe Kebede']);
    expect((await find('search=P000001')).names).toEqual(['Tigist Abebe']);
    expect(await find('search=%25')).toEqual({ names: [], total: 0 });
    expect(await find('pageSize=1&page=2')).toEqual({ names: ['Tigist Abebe'], total: 2 });

    const one = await as(app, auditor, 'get', `/patients/${inactive.body.id}`);
    expect(one.body.fullName).toBe('Abebech Tadesse');
  });

  it('lets an auditor read but not register, and keeps patient records from a cashier', async () => {
    expect((await as(app, auditor, 'post', '/patients').send({ fullName: 'A', sex: 'male', ageYears: 3 })).status).toBe(
      403,
    );
    expect((await as(app, cashier, 'get', '/patients')).status).toBe(403);
    expect((await as(app, cashier, 'post', '/patients').send({ fullName: 'A', sex: 'male', ageYears: 3 })).status).toBe(
      403,
    );
  });

  it('never deletes a patient or changes its number', async () => {
    const { body: patient } = await register({ fullName: 'Abebe', sex: 'male', ageYears: 40 });
    await expect(db.deleteFrom('patient').where('id', '=', patient.id).execute()).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      db.updateTable('patient').set({ code: 'P999999' }).where('id', '=', patient.id).execute(),
    ).rejects.toMatchObject({ code: '23001' });
  });

  it('keeps the allergy record when other fields change, and never lists it as changed', async () => {
    const { body: patient } = await register({ fullName: 'Abebe', sex: 'male', ageYears: 40 });
    await as(app, technician, 'put', `/patients/${patient.id}/allergy-status`).send({ status: 'no_known' });
    const res = await as(app, technician, 'patch', `/patients/${patient.id}`).send({ phone: '0911 000000' });
    expect(res.body.allergyRecord.status).toBe('no_known');
    const [updated] = await auditOf('patient.updated');
    expect(updated?.data).toEqual({ code: 'P000001', changed: ['phone'] });
  });
});

describe('allergy records (#160, CA-04)', () => {
  let patientId: string;
  let amoxicillin: string;
  const allergies = (path = '') => as(app, technician, 'post', `/patients/${patientId}/allergies${path}`);
  const coded = { reactionType: 'allergy', severity: 'severe', source: 'patient_reported', reaction: 'Rash' };

  beforeEach(async () => {
    patientId = (await register({ fullName: 'Almaz Tesfaye', sex: 'female', ageYears: 30 })).body.id;
    amoxicillin = (
      await owner.db.insertInto('generic').values({ inn_name: 'Amoxicillin' }).returning('id').executeTakeFirstOrThrow()
    ).id;
  });

  it('starts every patient as not recorded, so "not asked" is never read as "none"', async () => {
    const { body } = await as(app, technician, 'get', `/patients/${patientId}`);
    expect(body.allergyRecord).toEqual({ status: 'not_recorded', changedAt: null, changedBy: null, entries: [] });
  });

  it('records a coded and an uncoded entry, who recorded them and when, and makes the patient recorded', async () => {
    const first = await allergies().send({ ...coded, genericId: amoxicillin });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await allergies().send({
      substance: '  Bee   stings ',
      reactionType: 'unknown',
      severity: 'unknown',
      source: 'clinician_documented',
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body).toEqual({
      status: 'recorded',
      changedAt: expect.stringMatching(/Z$/),
      changedBy: { id: expect.any(String), name: expect.any(String) },
      entries: [
        {
          id: expect.any(String),
          generic: { id: amoxicillin, innName: 'Amoxicillin' },
          substance: null,
          reactionType: 'allergy',
          reaction: 'Rash',
          severity: 'severe',
          source: 'patient_reported',
          recordedBy: { id: second.body.changedBy.id, name: expect.any(String) },
          recordedAt: expect.any(String),
        },
        expect.objectContaining({ generic: null, substance: 'Bee stings', reaction: null }),
      ],
    });
    expect(second.body.changedAt > first.body.changedAt).toBe(true);
    const audited = await auditOf('patient.allergy_added');
    expect(audited.map((event) => event.data)).toEqual([
      { allergyId: first.body.entries[0].id, coded: true, severity: 'severe', from: 'not_recorded' },
      { allergyId: expect.any(String), coded: false, severity: 'unknown', from: 'recorded' },
    ]);
    expect(JSON.stringify(audited)).not.toMatch(/Rash|Bee|Amoxicillin/);
  });

  it('asks for a generic or a substance, not both, and one entry per generic', async () => {
    for (const body of [coded, { ...coded, genericId: amoxicillin, substance: 'Amoxil' }]) {
      const res = await allergies().send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.details.issues[0].path).toEqual(['body', 'genericId']);
    }
    expect((await allergies().send({ ...coded, genericId: crypto.randomUUID() })).status).toBe(404);
    expect((await allergies().send({ ...coded, genericId: amoxicillin })).status).toBe(201);
    const again = await allergies().send({ ...coded, genericId: amoxicillin });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'genericId' } });
  });

  it('removes an entry made in error with a reason, keeps it on file, and the last one makes the patient not recorded', async () => {
    const { body: added } = await allergies().send({ ...coded, genericId: amoxicillin });
    const entryId = added.entries[0].id as string;
    expect((await allergies(`/${entryId}/remove`).send({ reason: ' ' })).status).toBe(400);
    const res = await allergies(`/${entryId}/remove`).send({ reason: 'Recorded for the wrong patient' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ status: 'not_recorded', changedAt: null, changedBy: null, entries: [] });
    expect((await allergies(`/${entryId}/remove`).send({ reason: 'Again' })).status).toBe(404);
    const kept = await owner.db
      .selectFrom('patient_allergy')
      .select(['removed_reason', 'removed_by'])
      .where('id', '=', entryId)
      .executeTakeFirstOrThrow();
    expect(kept).toEqual({ removed_reason: 'Recorded for the wrong patient', removed_by: expect.any(String) });
    expect((await auditOf('patient.allergy_removed')).map((event) => event.data)).toEqual([
      { allergyId: entryId, status: 'not_recorded' },
    ]);
    // The generic may be recorded again once the wrong entry is removed.
    expect((await allergies().send({ ...coded, genericId: amoxicillin })).status).toBe(201);
  });

  it('confirms no known allergies only for a patient without entries', async () => {
    const res = await as(app, technician, 'put', `/patients/${patientId}/allergy-status`).send({ status: 'no_known' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: 'no_known', changedAt: expect.any(String), entries: [] });
    expect((await auditOf('patient.allergy_status_confirmed')).map((event) => event.data)).toEqual([
      { status: 'no_known', from: 'not_recorded' },
    ]);
    const { body: recorded } = await allergies().send({ ...coded, genericId: amoxicillin });
    expect(recorded.status).toBe('recorded');
    const refused = await as(app, technician, 'put', `/patients/${patientId}/allergy-status`).send({
      status: 'no_known',
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: 'ALLERGY_STATUS', details: { status: 'recorded' } });
    const notRecorded = await as(app, technician, 'put', `/patients/${patientId}/allergy-status`).send({
      status: 'not_recorded',
    });
    expect(notRecorded.status).toBe(400);
  });

  it('keeps earlier free-text allergies as notes, shown and never matched, that may only be cleared', async () => {
    await owner.db.updateTable('patient').set({ allergies: 'Penicillin' }).where('id', '=', patientId).execute();
    const { body } = await as(app, technician, 'get', `/patients/${patientId}`);
    expect(body).toMatchObject({ earlierAllergyNotes: 'Penicillin', allergyRecord: { status: 'not_recorded' } });
    const changed = await as(app, technician, 'patch', `/patients/${patientId}`).send({
      earlierAllergyNotes: 'Sulfa',
    });
    expect(changed.status).toBe(400);
    const cleared = await as(app, technician, 'patch', `/patients/${patientId}`).send({ earlierAllergyNotes: null });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.earlierAllergyNotes).toBeNull();
    const [updated] = await auditOf('patient.updated');
    expect(updated?.data).toEqual({ code: 'P000001', changed: ['earlierAllergyNotes'] });
  });

  it("lets an auditor read the record but only the counter's clinical staff change it", async () => {
    expect((await as(app, auditor, 'post', `/patients/${patientId}/allergies`).send(coded)).status).toBe(403);
    expect(
      (await as(app, cashier, 'put', `/patients/${patientId}/allergy-status`).send({ status: 'no_known' })).status,
    ).toBe(403);
    const { body } = await as(app, auditor, 'get', `/patients/${patientId}`);
    expect(body.allergyRecord.status).toBe('not_recorded');
  });

  it('never changes or deletes an entry, and keeps the status in step with the entries', async () => {
    const { body: added } = await allergies().send({ ...coded, genericId: amoxicillin });
    const entryId = added.entries[0].id as string;
    await expect(db.deleteFrom('patient_allergy').where('id', '=', entryId).execute()).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      db.updateTable('patient_allergy').set({ severity: 'mild' }).where('id', '=', entryId).execute(),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      db.updateTable('patient').set({ allergy_status: 'no_known' }).where('id', '=', patientId).execute(),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
