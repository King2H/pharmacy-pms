import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type BatchSales, type Prescription, type SaleTrace } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { allergyCheckFor, noKnownAllergies } from '../../tests/allergies.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * Batch trace both ways (#140, FR-BAT-5): forward from a batch to the sales that took it and the patients they were
 * dispensed to, for a recall; backward from a sale to its batches, their goods receipts and suppliers. Both are read
 * from the stock ledger, so they agree with it by construction; the tests check that they do.
 */

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellable: string;
let manager: Signed;
let pharmacist: Signed;
let auditor: Signed;
let keeper: Signed;
let technician: Signed;
let cash: string;
let ids: { patient: string; prescriber: string; amoxicillin: string; supplier: string };
let amoxil: { id: string; tablet: string };
let receipt: { id: string; number: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c2';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellable = setup.locations.find((location) => location.kind === 'sellable')!.id;
  app = createApp({ db });
  const managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['catalog.manage', 'prices.change', 'patients.manage', 'purchasing.manage', 'day.close'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'pos.void', 'pos.return', 'rx.dispense', 'batches.block', 'patients.view'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'keeper', { branchIds: [branchId], permissions: ['inventory.adjust'] });
  keeper = await signIn(app, 'keeper');
  await addStaff(db, 'technician', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'patients.view'],
    qualification: 'druggist',
  });
  technician = await signIn(app, 'technician');
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;

  const created = async (path: string, body: object) => {
    const res = await as(app, manager, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  ids = {
    patient: await created('/patients', { fullName: 'Tesfaye Alemu', sex: 'male', ageYears: 60, phone: '0911000000' }),
    prescriber: await created('/prescribers', {
      fullName: 'Dr Dawit Haile',
      profession: 'physician',
      licenceNumber: 'MD-1234',
    }),
    amoxicillin: (
      await db.insertInto('generic').values({ inn_name: 'Amoxicillin' }).returning('id').executeTakeFirstOrThrow()
    ).id,
    supplier: await created('/suppliers', { name: 'Ethio Pharma Import' }),
  };
  for (const patient of [ids.patient]) await noKnownAllergies(db, patient, managerId);
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const productId = await created('/products', {
    brandName: 'Amoxil',
    categoryId,
    productClass: 'rx',
    genericId: ids.amoxicillin,
  });
  const unit = await as(app, manager, 'post', `/products/${productId}/units`).send({ nameEn: 'Tablet', factor: 1 });
  await as(app, manager, 'post', `/products/${productId}/units/${unit.body.id}/prices`).send({ price: '5' });
  amoxil = { id: productId, tablet: unit.body.id as string };

  // Batch AMX1 comes in by a goods receipt; batch AMX0, expiring sooner, was there at opening.
  const draft = await as(app, manager, 'post', '/goods-receipts').send({
    supplierId: ids.supplier,
    supplierInvoiceNo: 'INV-9',
    invoiceDate: today(),
    lines: [
      {
        productUnitId: amoxil.tablet,
        batchNo: 'AMX1',
        expiry: addDays(today(), 730),
        paidQty: 100,
        bonusQty: 0,
        unitCost: '2',
        locationId: sellable,
      },
    ],
  });
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);
  const posted = await as(app, manager, 'post', `/goods-receipts/${draft.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  receipt = { id: draft.body.id, number: draft.body.number };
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
          productId,
          batchNo: 'AMX0',
          expiry: { date: addDays(today(), 200), precision: 'day' },
          mfgDate: null,
          locationId: sellable,
          baseQuantity: 4,
          unitCost: '2',
        },
      ],
    }),
  );

  const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id as string;
  const shift = await as(app, pharmacist, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
  expect(shift.status, JSON.stringify(shift.body)).toBe(201);
});

const dispense = async (quantity: number) => {
  const rx = await as(app, manager, 'post', '/prescriptions').send({
    patientId: ids.patient,
    prescriberId: ids.prescriber,
    issueDate: today(),
    kind: 'normal',
    items: [{ genericId: ids.amoxicillin, quantity: 30 }],
  });
  expect(rx.status, JSON.stringify(rx.body)).toBe(201);
  const prescription = rx.body as Prescription;
  const res = await as(app, pharmacist, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    prescriptionId: prescription.id,
    lines: [{ unitId: amoxil.tablet, quantity, prescriptionItemId: prescription.items[0]!.id }],
    payments: [{ methodId: cash, amount: `${quantity * 5}` }],
    allergyCheck: await allergyCheckFor(db, prescription.id),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { ...(res.body as { id: string; number: string }), prescription };
};
const batchId = async (batchNo: string) =>
  (await db.selectFrom('batch').select('id').where('batch_no', '=', batchNo).executeTakeFirstOrThrow()).id;
/** The trace reads that named patients, written after `since` (the audit is kept between tests). */
const patientReads = async (since: string) =>
  db
    .selectFrom('audit_event')
    .select(['action', 'entity_id'])
    .where('action', '=', 'batch.patients_viewed')
    .where('seq', '>', since)
    .execute();
const lastSeq = async () =>
  String(
    (await sql<{ seq: string }>`SELECT coalesce(max(seq), 0)::text AS seq FROM audit_event`.execute(db)).rows[0]!.seq,
  );
/** What the ledger says sales took of a batch, less what voids and returns gave back. */
const ledgerNet = async (id: string) =>
  (
    await sql<{ net: number }>`
      SELECT coalesce(-sum(m.qty_delta), 0)::int AS net FROM stock_movement m JOIN lot l ON l.id = m.lot_id
      WHERE l.batch_id = ${id} AND m.branch_id = ${branchId} AND m.doc_type IN ('SAL', 'VOD', 'SRT')`.execute(db)
  ).rows[0]!.net;

describe('forward trace: batch → sales → patients', () => {
  it('lists every sale that took the batch, what came back, and who it went to, agreeing with the ledger', async () => {
    // FEFO takes the 4 tablets of AMX0 first, then 6 of AMX1.
    const first = await dispense(10);
    const second = await dispense(5);
    const voided = await as(app, pharmacist, 'post', `/sales/${second.id}/void`).send({ reason: 'Wrong patient' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    const returned = await as(app, pharmacist, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: first.id,
      reason: 'Unopened strip',
      refund: { methodId: cash },
      lines: [{ lineNo: 1, quantity: 2 }],
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);

    const amx1 = await batchId('AMX1');
    const since = await lastSeq();
    const res = await as(app, pharmacist, 'get', `/batches/${amx1}/sales`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const trace = res.body as BatchSales;
    expect(trace.batch).toMatchObject({ batchNo: 'AMX1', product: { id: amoxil.id, brandName: 'Amoxil' } });
    expect(trace.patientsShown).toBe(true);
    expect(trace.sales.map((s) => [s.sale.number, s.given, s.voided])).toEqual([
      [second.number, 5, true],
      [first.number, 6, false],
    ]);
    expect(trace.sales[0]).toMatchObject({ returned: 5, prescription: { id: second.prescription.id } });
    expect(trace.sales[1]).toMatchObject({
      patient: { id: ids.patient, fullName: 'Tesfaye Alemu', phone: '0911000000' },
      customer: null,
    });
    // Agrees with the ledger: what sales took, less what came back.
    expect(trace.totals.given - trace.totals.returned).toBe(trace.totals.net);
    expect(trace.totals.net).toBe(await ledgerNet(amx1));
    expect(trace.totals.net + (await ledgerNet(await batchId('AMX0')))).toBe(10 - 2);

    expect(await patientReads(since)).toEqual([{ action: 'batch.patients_viewed', entity_id: amx1 }]);
  });

  it('names no patient without patients.view, and is refused to those who read no batches', async () => {
    await dispense(10);
    const amx1 = await batchId('AMX1');
    const since = await lastSeq();
    for (const reader of [auditor, keeper]) {
      const res = await as(app, reader, 'get', `/batches/${amx1}/sales`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ patientsShown: false, sales: [{ patient: null, prescription: {} }] });
    }
    expect(await patientReads(since)).toEqual([]);
    expect((await as(app, technician, 'get', `/batches/${amx1}/sales`)).status).toBe(403);
    expect((await as(app, pharmacist, 'get', `/batches/${randomUUID()}/sales`)).status).toBe(404);
  });
});

describe('backward trace: sale → batch → goods receipt → supplier', () => {
  it('gives the batches each line took, how each came in, and the receipts and suppliers of the batch', async () => {
    const sale = await dispense(10);
    const res = await as(app, auditor, 'get', `/sales/${sale.id}/trace`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const trace = res.body as SaleTrace;
    expect(trace.sale).toEqual({ id: sale.id, number: sale.number, businessDate: today() });
    expect(trace.lines).toHaveLength(1);
    const [opening, received] = trace.lines[0]!.lots;
    expect(opening).toMatchObject({
      batch: { batchNo: 'AMX0' },
      quantity: 4,
      source: 'opening',
      document: { type: 'OPN' },
      receipts: [],
    });
    expect(received).toMatchObject({
      batch: { batchNo: 'AMX1' },
      quantity: 6,
      source: 'receipt',
      document: { type: 'GRN', id: receipt.id, number: receipt.number, party: 'Ethio Pharma Import' },
      receipts: [
        {
          document: { type: 'GRN', id: receipt.id, number: receipt.number },
          receivedOn: today(),
          supplier: { id: ids.supplier, name: 'Ethio Pharma Import' },
          supplierInvoiceNo: 'INV-9',
        },
      ],
    });
    // Agrees with the ledger: the lots and quantities the sale's movements took.
    const moved = await sql<{ lot_id: string; qty: number }>`
      SELECT lot_id, (-sum(qty_delta))::int AS qty FROM stock_movement
      WHERE doc_type = 'SAL' AND doc_id = ${sale.id} GROUP BY lot_id`.execute(db);
    expect(Object.fromEntries(moved.rows.map((row) => [row.lot_id, row.qty]))).toEqual(
      Object.fromEntries(trace.lines[0]!.lots.map((lot) => [lot.lotId, lot.quantity])),
    );

    expect((await as(app, technician, 'get', `/sales/${sale.id}/trace`)).status).toBe(403);
    expect((await as(app, auditor, 'get', `/sales/${randomUUID()}/trace`)).status).toBe(404);
  });
});
