import { businessDate, type AuditEvent, type Prescription } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * Reads of patient records are audited (#117, R10): who opened which patient, prescription or history, and when;
 * a list or search records what was asked for, never the search text or the patients shown. The audit log finds
 * everything about one patient by their number.
 */

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let manager: Signed;
let pharmacist: Signed;
let auditor: Signed;
let reviewer: Signed;
let patient: { id: string; code: string };
let other: { id: string; code: string };
let rx: Prescription;

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  const branchIds = [setup.branch.id];
  app = createApp({ db });
  await addStaff(db, 'manager', { branchIds, permissions: ['patients.manage'] });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'pharmacist', {
    branchIds,
    permissions: ['pos.sell', 'rx.dispense', 'patients.view'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'auditor', { branchIds, permissions: ['reports.all'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'reviewer', { branchIds, permissions: ['audit.view'] });
  reviewer = await signIn(app, 'reviewer');

  const register = async (fullName: string) => {
    const res = await as(app, manager, 'post', '/patients').send({ fullName, sex: 'female', ageYears: 40 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; code: string };
  };
  patient = await register('Almaz Kebede');
  other = await register('Hana Tesfaye');
  const prescriberRes = await as(app, manager, 'post', '/prescribers').send({
    fullName: 'Dr Dawit Haile',
    profession: 'physician',
    licenceNumber: 'MD-1234',
  });
  const generic = await db
    .insertInto('generic')
    .values({ inn_name: 'Amoxicillin' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const rxRes = await as(app, manager, 'post', '/prescriptions').send({
    patientId: patient.id,
    prescriberId: prescriberRes.body.id,
    kind: 'normal',
    issueDate: businessDate(new Date()),
    items: [{ genericId: generic.id, quantity: 21 }],
  });
  expect(rxRes.status, JSON.stringify(rxRes.body)).toBe(201);
  rx = rxRes.body as Prescription;
});

/** Read events of one user, oldest first. The audit trail is kept between tests, so it is read from this one's ids. */
const readsBy = async (userName: string) => {
  const rows = await db
    .selectFrom('audit_event')
    .innerJoin('app_user', 'app_user.id', 'audit_event.user_id')
    .select(['action', 'entity_type as entityType', 'entity_id as entityId', 'data'])
    .where('app_user.username', '=', userName)
    .where('action', 'in', [
      'patient.viewed',
      'patient.searched',
      'patient.history_viewed',
      'patient.prescriptions_viewed',
      'prescription.viewed',
      'prescription.searched',
      'prescription.attachment_viewed',
      'prescription.register_viewed',
    ])
    .orderBy('seq')
    .execute();
  return rows.filter(
    (row) =>
      row.entityId === null || [patient.id, other.id, rx.id, 'prescription', 'controlled'].includes(row.entityId),
  );
};

describe('patient reads (#117)', () => {
  it('records who opened a patient, a prescription and a history, once per read in its window', async () => {
    for (let i = 0; i < 2; i += 1) {
      expect((await as(app, pharmacist, 'get', `/patients/${patient.id}`)).status).toBe(200);
    }
    expect((await as(app, pharmacist, 'get', `/prescriptions/${rx.id}`)).status).toBe(200);
    expect((await as(app, pharmacist, 'get', `/patients/${patient.id}/dispensing`)).status).toBe(200);
    expect((await as(app, pharmacist, 'get', `/prescriptions?patientId=${patient.id}`)).status).toBe(200);
    // Nothing was read: nothing is recorded.
    expect((await as(app, pharmacist, 'get', '/patients/0190a6a2-0000-7000-8000-000000000999')).status).toBe(404);

    expect(await readsBy('pharmacist')).toEqual([
      { action: 'patient.viewed', entityType: 'patient', entityId: patient.id, data: {} },
      { action: 'prescription.viewed', entityType: 'prescription', entityId: rx.id, data: {} },
      { action: 'patient.history_viewed', entityType: 'patient', entityId: patient.id, data: { page: 1 } },
      {
        action: 'patient.prescriptions_viewed',
        entityType: 'patient',
        entityId: patient.id,
        data: { search: false, state: 'all', kind: null, page: 1 },
      },
    ]);
  });

  it('records a search without its text or the patients found', async () => {
    expect((await as(app, pharmacist, 'get', '/patients?search=Almaz')).status).toBe(200);
    expect((await as(app, pharmacist, 'get', '/patients?search=Kebede')).status).toBe(200);
    expect((await as(app, pharmacist, 'get', '/patients?search=Almaz&page=2')).status).toBe(200);
    expect((await as(app, pharmacist, 'get', '/prescriptions?search=Almaz')).status).toBe(200);
    const reads = await readsBy('pharmacist');
    expect(reads).toEqual([
      {
        action: 'patient.searched',
        entityType: 'patient',
        entityId: null,
        data: { search: true, status: 'active', page: 1 },
      },
      {
        action: 'patient.searched',
        entityType: 'patient',
        entityId: null,
        data: { search: true, status: 'active', page: 2 },
      },
      {
        action: 'prescription.searched',
        entityType: 'prescription',
        entityId: null,
        data: { search: true, state: 'all', kind: null, page: 1 },
      },
    ]);
    expect(JSON.stringify(reads)).not.toMatch(/Almaz|Kebede|P0/);
  });

  it('records a register read only when it names patients', async () => {
    expect((await as(app, pharmacist, 'get', '/prescription-register')).status).toBe(200);
    expect((await as(app, auditor, 'get', '/prescription-register')).status).toBe(200);
    expect((await as(app, auditor, 'get', '/controlled-register')).status).toBe(200);
    expect((await readsBy('pharmacist')).map((read) => [read.action, read.entityId])).toEqual([
      ['prescription.register_viewed', 'prescription'],
    ]);
    expect(await readsBy('auditor')).toEqual([]);
  });

  it('finds everything about one patient by their number in the audit log', async () => {
    await as(app, pharmacist, 'get', `/patients/${patient.id}`);
    await as(app, pharmacist, 'get', `/prescriptions/${rx.id}`);
    await as(app, pharmacist, 'get', `/patients/${other.id}`);
    const res = await as(app, reviewer, 'get', `/audit-events?patient=${patient.code.toLowerCase()}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const events = (res.body as { events: AuditEvent[] }).events;
    expect(events.map((event) => [event.action, event.entityId, event.userName])).toEqual([
      ['prescription.viewed', rx.id, 'pharmacist Bekele'],
      ['patient.viewed', patient.id, 'pharmacist Bekele'],
      ['prescription.created', rx.id, 'manager Bekele'],
      ['patient.created', patient.id, 'manager Bekele'],
    ]);

    expect((await as(app, reviewer, 'get', '/audit-events?patient=P999999')).body.events).toEqual([]);
    expect((await as(app, reviewer, 'get', '/audit-events?patient=Almaz')).status).toBe(400);
  });
});
