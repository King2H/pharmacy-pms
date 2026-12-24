import { randomUUID } from 'node:crypto';
import {
  addDays,
  businessDate,
  type DispensingOrder,
  type ExceptionDocuments,
  type Prescription,
  type Sale,
} from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PASSWORD, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * The allergy check at verification (#160, CA-04 §4.1): the pharmacist acknowledges the patient's allergy record, a
 * patient never asked is asked first, an exact generic match warns, and a warning is passed only with an override
 * (a reason and a note) kept on the sale or order, in the audit trail and in the exceptions report.
 */

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let manager: Signed;
let technician: Signed;
let pharmacist: Signed;
let pharmacistId: string;
let cashier: Signed;
let auditor: Signed;
let cash: string;
let patientId: string;
let prescriberId: string;
let amoxicillin: string;
let amoxil: { id: string; tablet: string };
let augmentin: { id: string; tablet: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  const branchId = setup.branch.id;
  const sellable = setup.locations.find((location) => location.kind === 'sellable')!.id;
  app = createApp({ db });
  const managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['catalog.manage', 'prices.change', 'patients.manage', 'settings.manage', 'day.close'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'technician', { branchIds: [branchId], permissions: ['pos.sell'], qualification: 'druggist' });
  technician = await signIn(app, 'technician');
  pharmacistId = await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'rx.dispense', 'patients.view'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  cashier = await signIn(app, 'cashier');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['audit.view'] });
  auditor = await signIn(app, 'auditor');
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;

  const created = async (path: string, body: object) => {
    const res = await as(app, manager, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  patientId = await created('/patients', { fullName: 'Almaz Kebede', sex: 'female', ageYears: 34 });
  prescriberId = await created('/prescribers', { fullName: 'Dr Dawit Haile', profession: 'physician' });
  amoxicillin = (
    await db.insertInto('generic').values({ inn_name: 'Amoxicillin' }).returning('id').executeTakeFirstOrThrow()
  ).id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string, extra: Record<string, unknown>) => {
    const id = await created('/products', { brandName, categoryId, productClass: 'rx', ...extra });
    const unit = await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 });
    await as(app, manager, 'post', `/products/${id}/units/${unit.body.id}/prices`).send({ price: '5' });
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: addDays(today(), -30),
        docType: 'OPN',
        docId: OPENING,
        source: 'opening',
        movementType: 'opening',
        userId: managerId,
        lines: [
          {
            productId: id,
            batchNo: `${brandName.slice(0, 3).toUpperCase()}1`,
            expiry: { date: addDays(today(), 400), precision: 'day' },
            mfgDate: null,
            locationId: sellable,
            baseQuantity: 100,
            unitCost: '2',
          },
        ],
      }),
    );
    return { id, tablet: unit.body.id as string };
  };
  amoxil = await product('Amoxil', { genericId: amoxicillin });
  // No generic: nothing to match an allergy against.
  augmentin = await product('Augmentin', {});

  for (const [who, name] of [
    [pharmacist, 'Till 1'],
    [cashier, 'Till 2'],
  ] as const) {
    const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name })).body.id as string;
    const res = await as(app, who, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
});

const prescribe = async (): Promise<Prescription> => {
  const res = await as(app, manager, 'post', '/prescriptions').send({
    patientId,
    prescriberId,
    issueDate: today(),
    kind: 'normal',
    items: [
      { genericId: amoxicillin, quantity: 20 },
      { productId: augmentin.id, quantity: 10 },
    ],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};
const amoxilLine = (rx: Prescription) => ({ unitId: amoxil.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id });
const augmentinLine = (rx: Prescription) => ({
  unitId: augmentin.tablet,
  quantity: 10,
  prescriptionItemId: rx.items[1]!.id,
});
const sell = (rx: Prescription, lines: object[], allergyCheck?: object) =>
  as(app, pharmacist, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    prescriptionId: rx.id,
    lines,
    payments: [{ methodId: cash, amount: `${lines.length * 50}` }],
    ...(allergyCheck ? { allergyCheck } : {}),
  });
/** The allergy record as the pharmacist sees it on the prescription. */
const record = async () => (await as(app, pharmacist, 'get', `/patients/${patientId}`)).body.allergyRecord;
const noKnown = async () => {
  const res = await as(app, manager, 'put', `/patients/${patientId}/allergy-status`).send({ status: 'no_known' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const allergicToAmoxicillin = async () => {
  const res = await as(app, manager, 'post', `/patients/${patientId}/allergies`).send({
    genericId: amoxicillin,
    reactionType: 'allergy',
    reaction: 'Rash and swelling',
    severity: 'severe',
    source: 'patient_reported',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};
const checks = () => db.selectFrom('allergy_check').selectAll().execute();
const overrideDocuments = async () => {
  const res = await as(app, auditor, 'get', '/reports/exceptions/documents').query({
    from: today(),
    to: today(),
    userId: pharmacistId,
    kind: 'allergyOverride',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as ExceptionDocuments;
};
const override = { reason: 'tolerated_before', note: 'Took amoxicillin last year without a reaction' };

describe('the allergy check at the counter (one step)', () => {
  it('refuses a patient whose allergies are not recorded, even acknowledged, until they are asked', async () => {
    const rx = await prescribe();
    const refused = await sell(rx, [augmentinLine(rx)], { recordSeen: '2026-01-01T00:00:00.000000Z' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: { reason: 'not_recorded', status: 'not_recorded', changedAt: null, warnings: [] },
    });
    expect(await db.selectFrom('sale').select('id').execute()).toEqual([]);

    await noKnown();
    const unacknowledged = await sell(rx, [augmentinLine(rx)]);
    expect(unacknowledged.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: { reason: 'not_acknowledged', status: 'no_known' },
    });
    const seen = (await record()).changedAt as string;
    expect(unacknowledged.body.error.details.changedAt).toBe(seen);

    const sold = await sell(rx, [augmentinLine(rx)], { recordSeen: seen });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    expect((sold.body as Sale).dispensing!.allergyCheck).toMatchObject({
      status: 'no_known',
      recordAt: seen,
      warnings: [],
      override: null,
      checkedBy: { id: pharmacistId },
    });
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'sale.completed')
      .where('entity_id', '=', (sold.body as Sale).id)
      .executeTakeFirstOrThrow();
    expect(audit.data).toMatchObject({ allergyStatus: 'no_known', allergyWarnings: 0, allergyOverride: null });
  });

  it('asks again when the record changed after the pharmacist saw it', async () => {
    const rx = await prescribe();
    await noKnown();
    const seen = (await record()).changedAt as string;
    await allergicToAmoxicillin();
    const res = await sell(rx, [augmentinLine(rx)], { recordSeen: seen });
    expect(res.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: { reason: 'changed', status: 'recorded' },
    });
    expect(res.body.error.details.changedAt).not.toBe(seen);
  });

  it('warns on a product of a coded generic, and goes on only with a reason and a note', async () => {
    const rx = await prescribe();
    await allergicToAmoxicillin();
    const seen = { recordSeen: (await record()).changedAt as string };
    const entry = (await record()).entries[0];

    const warned = await sell(rx, [amoxilLine(rx), augmentinLine(rx)], seen);
    expect(warned.status).toBe(409);
    expect(warned.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: {
        reason: 'override_required',
        // Only Amoxil, made of amoxicillin: Augmentin has no generic to match.
        warnings: [
          {
            allergyId: entry.id,
            genericId: amoxicillin,
            innName: 'Amoxicillin',
            severity: 'severe',
            productId: amoxil.id,
            brandName: 'Amoxil',
          },
        ],
      },
    });

    // A cashier who does not see patients, with the pharmacist verifying, is refused without being told the allergy.
    const byCashier = await as(app, cashier, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      prescriptionId: rx.id,
      lines: [amoxilLine(rx)],
      payments: [{ methodId: cash, amount: '50' }],
      verification: { username: 'pharmacist', password: STAFF_PASSWORD },
      allergyCheck: seen,
    });
    expect(byCashier.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: { reason: 'override_required' },
    });
    expect(byCashier.body.error.details).not.toHaveProperty('warnings');

    for (const bad of [
      { note: override.note },
      { reason: override.reason },
      { reason: override.reason, note: '  ' },
      { reason: 'felt_like_it', note: override.note },
    ]) {
      const res = await sell(rx, [amoxilLine(rx)], { ...seen, override: bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await checks()).toEqual([]);

    const sold = await sell(rx, [amoxilLine(rx), augmentinLine(rx)], { ...seen, override });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const sale = sold.body as Sale;
    expect(sale.dispensing!.allergyCheck).toMatchObject({
      status: 'recorded',
      warnings: [{ productId: amoxil.id, genericId: amoxicillin }],
      override,
    });

    // The audit trail has the reason, not the note or what the patient reacts to.
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'sale.completed')
      .where('entity_id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(audit.data).toMatchObject({
      allergyStatus: 'recorded',
      allergyWarnings: 1,
      allergyOverride: override.reason,
    });
    expect(JSON.stringify(audit.data)).not.toMatch(/Amoxicillin|reaction|Rash/i);

    expect((await overrideDocuments()).documents).toEqual([
      expect.objectContaining({ type: 'sale', id: sale.id, number: sale.number, note: override.reason }),
    ]);
  });

  it('never matches free text, and keeps no override when nothing warned', async () => {
    const rx = await prescribe();
    const res = await as(app, manager, 'post', `/patients/${patientId}/allergies`).send({
      substance: 'Amoxicillin (Amoxil)',
      reactionType: 'allergy',
      severity: 'severe',
      source: 'patient_reported',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sold = await sell(rx, [amoxilLine(rx)], { recordSeen: (await record()).changedAt, override });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    expect((sold.body as Sale).dispensing!.allergyCheck).toMatchObject({ warnings: [], override: null });
    expect((await overrideDocuments()).total).toBe(0);
  });

  it('keeps the check as it was: it is neither changed nor removed', async () => {
    const rx = await prescribe();
    await noKnown();
    await sell(rx, [augmentinLine(rx)], { recordSeen: (await record()).changedAt });
    const [check] = await checks();
    await expect(
      db.updateTable('allergy_check').set({ override_reason: 'other' }).where('id', '=', check!.id).execute(),
    ).rejects.toThrow(/permission denied/);
    await expect(db.deleteFrom('allergy_check').where('id', '=', check!.id).execute()).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('the allergy check on a dispensing order (two steps)', () => {
  beforeEach(async () => {
    const res = await as(app, manager, 'put', '/settings/pos.counter_mode').send({
      scope: 'organization',
      value: 'two_step',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });
  const prepare = async (rx: Prescription) => {
    const res = await as(app, technician, 'post', '/dispensing-orders').send({
      prescriptionId: rx.id,
      lines: [amoxilLine(rx)],
      note: '',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as DispensingOrder;
  };
  const verify = (order: DispensingOrder, allergyCheck?: object) =>
    as(app, pharmacist, 'post', `/dispensing-orders/${order.id}/verify`).send(allergyCheck ? { allergyCheck } : {});

  it('is done when the pharmacist verifies, kept with the order and with the sale that pays it', async () => {
    const rx = await prescribe();
    const order = await prepare(rx);
    const notRecorded = await verify(order, { recordSeen: '2026-01-01T00:00:00.000000Z' });
    expect(notRecorded.status).toBe(409);
    expect(notRecorded.body.error).toMatchObject({
      code: 'ALLERGY_CHECK_REQUIRED',
      details: { reason: 'not_recorded' },
    });

    await allergicToAmoxicillin();
    const seen = { recordSeen: (await record()).changedAt as string };
    expect((await verify(order, seen)).body.error).toMatchObject({ details: { reason: 'override_required' } });
    const refused = await verify(order, { ...seen, override: { reason: 'other' } });
    expect(refused.status).toBe(400);
    const read = await as(app, pharmacist, 'get', `/dispensing-orders/${order.id}`);
    expect(read.body).toMatchObject({ status: 'open', allergyCheck: null });

    const overridden = { reason: 'prescriber_confirmed', note: 'Dr Dawit confirmed by phone' };
    const verified = await verify(order, { ...seen, override: overridden });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body).toMatchObject({
      status: 'verified',
      allergyCheck: { status: 'recorded', override: overridden, checkedBy: { id: pharmacistId } },
    });
    // Health information: not shown to a technician who does not see patients.
    expect((await as(app, technician, 'get', `/dispensing-orders/${order.id}`)).body.allergyCheck).toBeNull();
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'dispensing_order.verified')
      .where('entity_id', '=', order.id)
      .executeTakeFirstOrThrow();
    expect(audit.data).toMatchObject({ allergyWarnings: 1, allergyOverride: 'prescriber_confirmed' });

    // The cashier pays; the order's check stands for the sale, which is not checked again.
    const paid = await as(app, cashier, 'post', `/dispensing-orders/${order.id}/pay`).send({
      idempotencyKey: randomUUID(),
      payments: [{ methodId: cash, amount: '50' }],
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const sale = (await as(app, pharmacist, 'get', `/sales/${paid.body.id}`)).body as Sale;
    expect(sale.dispensing!.allergyCheck).toEqual(verified.body.allergyCheck);
    expect(await checks()).toHaveLength(1);
    // Health information: the cashier who paid, who does not see patients, is not shown it.
    expect(paid.body.dispensing.allergyCheck).toBeNull();
    expect((await as(app, cashier, 'get', `/sales/${paid.body.id}`)).body.dispensing.allergyCheck).toBeNull();

    expect((await overrideDocuments()).documents).toEqual([
      expect.objectContaining({ type: 'dispensing_order', id: order.id, number: order.number }),
    ]);
  });
});
