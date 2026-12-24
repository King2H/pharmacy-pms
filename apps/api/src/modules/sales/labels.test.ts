import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type DispensingLabelSheet, type DispensingOrder, type Prescription } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { allergyCheckFor, noKnownAllergies } from '../../tests/allergies.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * Dispensing labels (#115, FR-RX-6): one per prescription item a sale or a verified dispensing order gives, with the
 * directions in both languages; a dispensing's prints are counted across its order and its sale, and a reprint is
 * audited.
 */

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let manager: Signed;
let pharmacist: Signed;
let technician: Signed;
let auditor: Signed;
let cash: string;
let ids: { patient: string; prescriber: string; amoxicillin: string; oral: string };
let amoxil: { id: string; tablet: string };
let panadol: { id: string; tablet: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  const sellable = setup.locations.find((location) => location.kind === 'sellable')!.id;
  app = createApp({ db });
  const managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['catalog.manage', 'prices.change', 'patients.manage', 'day.close', 'settings.manage'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'pos.void', 'rx.dispense', 'rx.controlled'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'technician', { branchIds: [branchId], permissions: ['pos.sell'], qualification: 'druggist' });
  technician = await signIn(app, 'technician');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all', 'patients.view'] });
  auditor = await signIn(app, 'auditor');
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;

  const created = async (path: string, body: object) => {
    const res = await as(app, manager, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  ids = {
    patient: await created('/patients', { fullName: 'Almaz Kebede', sex: 'female', ageYears: 34 }),
    prescriber: await created('/prescribers', {
      fullName: 'Dr Dawit Haile',
      profession: 'physician',
      licenceNumber: 'MD-1234',
    }),
    amoxicillin: (
      await db.insertInto('generic').values({ inn_name: 'Amoxicillin' }).returning('id').executeTakeFirstOrThrow()
    ).id,
    oral: (
      await db.selectFrom('administration_route').select('id').where('code', '=', 'oral').executeTakeFirstOrThrow()
    ).id,
  };
  for (const patient of [ids.patient]) await noKnownAllergies(db, patient, managerId);
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string, extra: Record<string, unknown>) => {
    const id = await created('/products', { brandName, categoryId, ...extra });
    const added = await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 });
    await as(app, manager, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price: '5' });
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
    return { id, tablet: added.body.id as string };
  };
  amoxil = await product('Amoxil', { productClass: 'rx', genericId: ids.amoxicillin });
  panadol = await product('Panadol', { productClass: 'otc' });

  const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id as string;
  const shift = await as(app, pharmacist, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
  expect(shift.status, JSON.stringify(shift.body)).toBe(201);
});

const prescribe = async (): Promise<Prescription> => {
  const res = await as(app, manager, 'post', '/prescriptions').send({
    patientId: ids.patient,
    prescriberId: ids.prescriber,
    issueDate: today(),
    kind: 'normal',
    items: [
      {
        genericId: ids.amoxicillin,
        quantity: 21,
        dose: '500 mg',
        frequency: 't.i.d.',
        duration: '7 days',
        routeId: ids.oral,
        instructions: 'After meals; finish the course',
      },
    ],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};
const sell = async (
  rx: Prescription | null,
  lines: { unitId: string; quantity: number; prescriptionItemId?: string }[],
) => {
  const res = await as(app, pharmacist, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    prescriptionId: rx?.id ?? null,
    lines,
    payments: [{ methodId: cash, amount: `${lines.reduce((sum, line) => sum + line.quantity * 5, 0)}` }],
    ...(rx ? { allergyCheck: await allergyCheckFor(db, rx.id) } : {}),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
};
const sheet = async (path: string, who = pharmacist) => {
  const res = await as(app, who, 'get', path);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as DispensingLabelSheet;
};
/** The audit trail is not emptied between tests: read the reprints of one document. */
const reprints = (action: string, entityId: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('action', '=', action)
    .where('entity_id', '=', entityId)
    .execute();

describe('dispensing labels', () => {
  it('labels each prescription item a sale gave, directions in both languages, and audits a reprint', async () => {
    const rx = await prescribe();
    const sale = await sell(rx, [
      { unitId: amoxil.tablet, quantity: 21, prescriptionItemId: rx.items[0]!.id },
      { unitId: panadol.tablet, quantity: 2 },
    ]);
    const read = await sheet(`/sales/${sale.id}/labels`);
    expect(read).toMatchObject({
      document: { type: 'sale', id: sale.id, number: sale.number },
      date: today(),
      patient: { fullName: 'Almaz Kebede' },
      prescription: { id: rx.id, prescriber: 'Dr Dawit Haile' },
      pharmacist: { name: expect.stringContaining('pharmacist') },
      prints: 0,
    });
    expect(read.pharmacy.nameEn).toBeTruthy();
    // The over-the-counter line has no label.
    expect(read.labels).toHaveLength(1);
    expect(read.labels[0]).toMatchObject({
      lineNo: 1,
      product: { brandName: 'Amoxil', genericName: 'Amoxicillin', productClass: 'rx' },
      quantity: 21,
      baseQuantity: 21,
      unit: { nameEn: 'Tablet' },
      dose: '500 mg',
      frequency: 't.i.d.',
      frequencyText: { en: 'three times a day', am: 'በቀን ሦስት ጊዜ' },
      duration: '7 days',
      route: { nameEn: expect.any(String), nameAm: expect.any(String) },
      instructions: 'After meals; finish the course',
      batches: [{ batchNo: 'AMO1', expiryDate: addDays(today(), 400), expiryPrecision: 'day' }],
    });

    const print = (lineNos: number[], who = pharmacist) =>
      as(app, who, 'post', `/sales/${sale.id}/labels/prints`).send({ lineNos });
    expect((await print([1])).body).toEqual({ printNo: 1, reprint: false });
    expect(await reprints('sale.labels_reprinted', sale.id)).toHaveLength(0);
    const again = await print([1], technician);
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ printNo: 2, reprint: true });
    expect(await reprints('sale.labels_reprinted', sale.id)).toMatchObject([
      { entity_id: sale.id, data: { number: sale.number, printNo: 2, lines: [1] } },
    ]);
    expect((await sheet(`/sales/${sale.id}/labels`)).prints).toBe(2);

    const otc = await print([2]);
    expect(otc.status).toBe(400);
    expect(otc.body.error.details.issues[0].path).toEqual(['body', 'lineNos']);
    expect((await print([1, 1])).status).toBe(400);
    expect((await as(app, auditor, 'get', `/sales/${sale.id}/labels`)).status).toBe(403);
    expect((await as(app, pharmacist, 'get', `/sales/${randomUUID()}/labels`)).status).toBe(404);

    // What a voided sale gave came back: nothing of it is labelled.
    const voided = await as(app, pharmacist, 'post', `/sales/${sale.id}/void`).send({ reason: 'Wrong patient' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    const refused = await as(app, pharmacist, 'get', `/sales/${sale.id}/labels`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: 'LABELS_UNAVAILABLE', details: { reason: 'voided' } });
    expect((await print([1])).body.error.details).toEqual({ reason: 'voided' });

    const counter = await sell(null, [{ unitId: panadol.tablet, quantity: 1 }]);
    const nothing = await as(app, pharmacist, 'get', `/sales/${counter.id}/labels`);
    expect(nothing.body.error).toMatchObject({ code: 'LABELS_UNAVAILABLE', details: { reason: 'nothing' } });
  });

  it('labels a verified dispensing order, and counts its prints with those of its sale', async () => {
    const mode = await as(app, manager, 'put', '/settings/pos.counter_mode').send({
      scope: 'organization',
      value: 'two_step',
    });
    expect(mode.status, JSON.stringify(mode.body)).toBe(200);
    const rx = await prescribe();
    const prepare = async () => {
      const res = await as(app, technician, 'post', '/dispensing-orders').send({
        prescriptionId: rx.id,
        lines: [{ unitId: amoxil.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id }],
        note: '',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as DispensingOrder;
    };
    const order = await prepare();
    const early = await as(app, technician, 'get', `/dispensing-orders/${order.id}/labels`);
    expect(early.body.error).toMatchObject({ code: 'LABELS_UNAVAILABLE', details: { reason: 'not_verified' } });
    const verified = await as(app, pharmacist, 'post', `/dispensing-orders/${order.id}/verify`).send({
      allergyCheck: await allergyCheckFor(db, rx.id),
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);

    const read = await sheet(`/dispensing-orders/${order.id}/labels`, technician);
    expect(read).toMatchObject({ document: { type: 'dispensing_order', number: order.number }, date: today() });
    // No batch is chosen until the order is paid.
    expect(read.labels).toMatchObject([{ lineNo: 1, quantity: 10, batches: [] }]);
    const first = await as(app, technician, 'post', `/dispensing-orders/${order.id}/labels/prints`).send({
      lineNos: [1],
    });
    expect(first.body).toEqual({ printNo: 1, reprint: false });

    const paid = await as(app, pharmacist, 'post', `/dispensing-orders/${order.id}/pay`).send({
      idempotencyKey: randomUUID(),
      payments: [{ methodId: cash, amount: '50' }],
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const saleId = (
      await db.selectFrom('dispensing_order').select('sale_id').where('id', '=', order.id).executeTakeFirstOrThrow()
    ).sale_id!;
    const ofSale = await sheet(`/sales/${saleId}/labels`);
    expect(ofSale.prints).toBe(1);
    expect(ofSale.labels[0]!.batches).toHaveLength(1);
    // The labels were printed when the order was verified: printing them from its sale is a reprint.
    const second = await as(app, pharmacist, 'post', `/sales/${saleId}/labels/prints`).send({ lineNos: [1] });
    expect(second.body).toEqual({ printNo: 2, reprint: true });
    expect(await reprints('sale.labels_reprinted', saleId)).toHaveLength(1);
    expect((await sheet(`/dispensing-orders/${order.id}/labels`)).prints).toBe(2);
    const third = await as(app, pharmacist, 'post', `/dispensing-orders/${order.id}/labels/prints`).send({
      lineNos: [1],
    });
    expect(third.body).toEqual({ printNo: 3, reprint: true });
    expect(await reprints('dispensing_order.labels_reprinted', order.id)).toMatchObject([
      { entity_id: order.id, data: { printNo: 3, lines: [1] } },
    ]);

    const cancelled = await prepare();
    await as(app, technician, 'post', `/dispensing-orders/${cancelled.id}/cancel`).send({ reason: 'Patient left' });
    const refused = await as(app, technician, 'get', `/dispensing-orders/${cancelled.id}/labels`);
    expect(refused.body.error).toMatchObject({ code: 'LABELS_UNAVAILABLE', details: { reason: 'cancelled' } });
  });
});
