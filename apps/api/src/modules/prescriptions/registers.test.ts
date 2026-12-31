import { randomUUID } from 'node:crypto';
import {
  addDays,
  businessDate,
  type ControlledRegister,
  type Prescription,
  type PrescriptionRegister,
  type StockCount,
} from '@pms/shared';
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
 * The registers (#114, FR-RX-5, FR-RPT-7, R4): the controlled drug register is the stock ledger read for controlled
 * medicines, so it agrees with what the branch holds by construction; the prescription register and a patient's
 * history list the sales that dispensed a prescription; a count of controlled medicines is signed off by a pharmacist.
 */

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: { sellable: string; store: string };
let manager: Signed;
let pharmacist: Signed;
let auditor: Signed;
let technician: Signed;
let counter: Signed;
let cash: string;
let ids: { patient: string; prescriber: string; morphine: string; amoxicillin: string };
let mst: { id: string; tablet: string };
let amoxil: { id: string; tablet: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  const at = (kind: string) => setup.locations.find((location) => location.kind === kind)!.id;
  locations = { sellable: at('sellable'), store: at('store') };
  app = createApp({ db });
  const managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: [
      'catalog.manage',
      'prices.change',
      'patients.manage',
      'day.close',
      'inventory.adjust',
      'inventory.adjust_approve',
    ],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'pos.void', 'rx.dispense', 'rx.controlled', 'patients.view'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'technician', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'patients.view'],
    qualification: 'druggist',
  });
  technician = await signIn(app, 'technician');
  await addStaff(db, 'counter', { branchIds: [branchId], permissions: ['inventory.adjust'] });
  counter = await signIn(app, 'counter');
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;

  const created = async (path: string, body: object) => {
    const res = await as(app, manager, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  const generic = async (innName: string) =>
    (await db.insertInto('generic').values({ inn_name: innName }).returning('id').executeTakeFirstOrThrow()).id;
  ids = {
    patient: await created('/patients', {
      fullName: 'Tesfaye Alemu',
      sex: 'male',
      ageYears: 60,
      idType: 'kebele_id',
      idNumber: 'AA-123456',
    }),
    prescriber: await created('/prescribers', {
      fullName: 'Dr Dawit Haile',
      profession: 'physician',
      licenceNumber: 'MD-1234',
    }),
    morphine: await generic('Morphine'),
    amoxicillin: await generic('Amoxicillin'),
  };
  for (const patient of [ids.patient]) await noKnownAllergies(db, patient, managerId);
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  /**
   * A product sold by the tablet at 5 birr, with 100 tablets brought in 35 days ago: always before the 1st of this
   * month, where the register's default period starts (on the 31st, 30 days ago is the 1st), and inside since().
   */
  const product = async (brandName: string, extra: Record<string, unknown>) => {
    const id = await created('/products', { brandName, categoryId, ...extra });
    const added = await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 });
    await as(app, manager, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price: '5' });
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: addDays(today(), -35),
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
            locationId: locations.sellable,
            baseQuantity: 100,
            unitCost: '2',
          },
        ],
      }),
    );
    return { id, tablet: added.body.id as string };
  };
  mst = await product('MST', { productClass: 'controlled', controlledSchedule: 'narcotic', genericId: ids.morphine });
  amoxil = await product('Amoxil', { productClass: 'rx', genericId: ids.amoxicillin });

  const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id as string;
  const shift = await as(app, pharmacist, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
  expect(shift.status, JSON.stringify(shift.body)).toBe(201);
});

const prescribe = async (body: object): Promise<Prescription> => {
  const res = await as(app, manager, 'post', '/prescriptions').send({
    patientId: ids.patient,
    prescriberId: ids.prescriber,
    issueDate: today(),
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};
const controlledRx = () =>
  prescribe({ kind: 'controlled', serialNumber: 'CS-000123', items: [{ genericId: ids.morphine, quantity: 30 }] });
const dispense = async (rx: Prescription, unitId: string, quantity: number) => {
  const res = await as(app, pharmacist, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    prescriptionId: rx.id,
    lines: [{ unitId, quantity, prescriptionItemId: rx.items[0]!.id }],
    payments: [{ methodId: cash, amount: `${quantity * 5}` }],
    allergyCheck: await allergyCheckFor(db, rx.id),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
};
const lotOf = async (productId: string) =>
  (
    await db
      .selectFrom('lot')
      .innerJoin('batch', 'batch.id', 'lot.batch_id')
      .select('lot.id')
      .where('batch.product_id', '=', productId)
      .executeTakeFirstOrThrow()
  ).id;
const held = async (productId: string) =>
  Number(
    (
      await sql<{ qty: string }>`
        SELECT coalesce(sum(sb.qty_on_hand), 0) AS qty FROM stock_balance sb
        JOIN lot l ON l.id = sb.lot_id JOIN batch b ON b.id = l.batch_id
        WHERE b.product_id = ${productId} AND sb.branch_id = ${branchId}`.execute(db)
    ).rows[0]!.qty,
  );
const register = async (who: Signed, query = '') => {
  const res = await as(app, who, 'get', `/controlled-register${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as ControlledRegister;
};
const since = () => `?from=${addDays(today(), -40)}`;

describe('the controlled drug register', () => {
  it('lists every receipt and issue of a controlled batch with its running balance, and ends where the ledger does', async () => {
    const rx = await controlledRx();
    const first = await dispense(rx, mst.tablet, 10);
    const second = await dispense(rx, mst.tablet, 5);
    const voided = await as(app, pharmacist, 'post', `/sales/${second.id}/void`).send({ reason: 'Wrong strength' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    // A move between the branch's own locations is no receipt and no issue.
    const transfer = await as(app, manager, 'post', '/stock-transfers').send({
      fromLocationId: locations.sellable,
      toLocationId: locations.store,
      lines: [{ lotId: await lotOf(mst.id), productUnitId: mst.tablet, quantity: 20 }],
    });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(201);
    const moved = await as(app, manager, 'post', `/stock-transfers/${transfer.body.id}/post`).send({});
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);

    const read = await register(pharmacist, since());
    expect(read.products.map((page) => page.product.brandName)).toEqual(['MST']);
    const page = read.products[0]!;
    expect(page).toMatchObject({
      product: { id: mst.id, controlledSchedule: 'narcotic' },
      opening: 0,
      received: 105,
      issued: 15,
      closing: 90,
    });
    expect(page.entries.map((e) => [e.kind, e.quantityIn, e.quantityOut, e.balance, e.batchBalance])).toEqual([
      ['opening', 100, 0, 100, 100],
      ['sale', 0, 10, 90, 90],
      ['sale', 0, 5, 85, 85],
      ['void', 5, 0, 90, 90],
    ]);
    expect(page.entries[1]).toMatchObject({
      document: { type: 'SAL', id: first.id, number: first.number },
      batch: { batchNo: 'MST1' },
      dispensing: {
        sale: { id: first.id },
        prescription: { id: rx.id, serialNumber: 'CS-000123' },
        patient: { fullName: 'Tesfaye Alemu', idType: 'kebele_id', idNumber: 'AA-123456' },
        prescriber: { fullName: 'Dr Dawit Haile', licenceNumber: 'MD-1234' },
        verifiedBy: { name: expect.stringContaining('pharmacist') },
      },
      by: expect.stringContaining('pharmacist'),
    });
    expect(page.entries[3]).toMatchObject({ party: second.number, reason: 'Wrong strength' });
    // Matches the ledger by construction: it ends at what the branch holds.
    expect(page.closing).toBe(await held(mst.id));
    expect(page.entries.at(-1)!.balance).toBe(page.closing);

    // From today: what came before is the opening balance.
    const todayOnly = await register(pharmacist);
    expect(todayOnly.products[0]).toMatchObject({ opening: 100, received: 5, issued: 15, closing: 90 });
    expect(todayOnly.products[0]!.entries[0]!.balance).toBe(90);

    // Each figure is the ledger's for the period (#140): moves between the branch's own locations net to nothing.
    const ledger = await sql<{ before: number; during: number }>`
      SELECT coalesce(sum(m.qty_delta) FILTER (WHERE m.business_date < ${today()}), 0)::int AS before,
             coalesce(sum(m.qty_delta) FILTER (WHERE m.business_date = ${today()}), 0)::int AS during
      FROM stock_movement m JOIN lot l ON l.id = m.lot_id JOIN batch b ON b.id = l.batch_id
      WHERE b.product_id = ${mst.id} AND m.branch_id = ${branchId}`.execute(db);
    expect(todayOnly.products[0]!.opening).toBe(ledger.rows[0]!.before);
    expect(todayOnly.products[0]!.received - todayOnly.products[0]!.issued).toBe(ledger.rows[0]!.during);
  });

  it('is read by pharmacists of controlled medicines and every-report readers, patients only with patients.view', async () => {
    await dispense(await controlledRx(), mst.tablet, 2);
    const audited = await register(auditor, since());
    expect(audited.products[0]!.entries[1]!.dispensing).toMatchObject({ patient: null });
    expect(audited.products[0]!.entries[1]!.dispensing!.prescription.serialNumber).toBe('CS-000123');
    const refused = await as(app, technician, 'get', '/controlled-register');
    expect(refused.status).toBe(403);

    const future = await as(app, pharmacist, 'get', `/controlled-register?to=${addDays(today(), 1)}`);
    expect(future.status).toBe(400);
    const reversed = await as(
      app,
      pharmacist,
      'get',
      `/controlled-register?from=${today()}&to=${addDays(today(), -1)}`,
    );
    expect(reversed.status).toBe(400);
    const notControlled = await as(app, pharmacist, 'get', `/controlled-register?productId=${amoxil.id}`);
    expect(notControlled.status).toBe(400);
    expect((await register(pharmacist, `${since()}&productId=${mst.id}`)).products).toHaveLength(1);
  });
});

describe('the prescription register', () => {
  it('lists every dispensing, newest first, a voided one marked, and a patient keeps their history', async () => {
    const controlled = await controlledRx();
    const first = await dispense(controlled, mst.tablet, 3);
    const normal = await prescribe({ kind: 'normal', items: [{ genericId: ids.amoxicillin, quantity: 20 }] });
    const second = await dispense(normal, amoxil.tablet, 10);
    await as(app, pharmacist, 'post', `/sales/${second.id}/void`).send({ reason: 'Patient left' });

    const res = await as(app, pharmacist, 'get', '/prescription-register');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const read = res.body as PrescriptionRegister;
    expect(read.total).toBe(2);
    expect(read.entries.map((e) => [e.sale.number, e.voided, e.prescription.kind])).toEqual([
      [second.number, true, 'normal'],
      [first.number, false, 'controlled'],
    ]);
    expect(read.entries[1]).toMatchObject({
      patient: { fullName: 'Tesfaye Alemu' },
      prescriber: { licenceNumber: 'MD-1234' },
      lines: [{ product: { brandName: 'MST', productClass: 'controlled' }, baseQuantity: 3, itemLineNo: 1 }],
    });
    const onlyControlled = await as(app, auditor, 'get', '/prescription-register?kind=controlled');
    expect(onlyControlled.body).toMatchObject({ total: 1, entries: [{ patient: null }] });
    const ofAmoxil = await as(app, pharmacist, 'get', `/prescription-register?productId=${amoxil.id}`);
    expect(ofAmoxil.body.entries.map((e: { sale: { id: string } }) => e.sale.id)).toEqual([second.id]);
    expect((await as(app, technician, 'get', '/prescription-register')).status).toBe(403);

    // The register agrees with the stock ledger (#140): what each sale gave is what the ledger issued for it.
    for (const entry of read.entries) {
      const issued = await sql<{ qty: number }>`
        SELECT coalesce(-sum(qty_delta), 0)::int AS qty FROM stock_movement
        WHERE doc_type = 'SAL' AND doc_id = ${entry.sale.id}`.execute(db);
      expect(entry.lines.reduce((sum, line) => sum + line.baseQuantity, 0)).toBe(issued.rows[0]!.qty);
    }
    // A period before today has none of today's dispensings.
    const before = await as(app, pharmacist, 'get', '/prescription-register').query({
      from: addDays(today(), -40),
      to: addDays(today(), -1),
    });
    expect(before.body).toMatchObject({ from: addDays(today(), -40), to: addDays(today(), -1), total: 0 });

    const history = await as(app, technician, 'get', `/patients/${ids.patient}/dispensing`);
    expect(history.status, JSON.stringify(history.body)).toBe(200);
    expect(history.body).toMatchObject({ from: null, to: null, total: 2 });
    expect((await as(app, technician, 'get', `/patients/${randomUUID()}/dispensing`)).status).toBe(404);
    expect((await as(app, auditor, 'get', `/patients/${ids.patient}/dispensing`)).status).toBe(403);
  });
});

describe('a count of controlled medicines', () => {
  it('is posted only once a pharmacist who did not count it signs it off, explaining any difference', async () => {
    const lot = await lotOf(mst.id);
    const started = await as(app, counter, 'post', '/stock-counts').send({ productIds: [mst.id, amoxil.id] });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const count = started.body as StockCount;
    expect(count.controlled).toEqual({ lines: 1, variances: null, signOff: null });
    const amoxilLot = await lotOf(amoxil.id);
    const record = (quantity: number) =>
      as(app, counter, 'put', `/stock-counts/${count.id}/lines`).send({
        lines: [
          { lotId: lot, locationId: locations.sellable, productUnitId: mst.tablet, quantity },
          {
            lotId: amoxilLot,
            locationId: locations.sellable,
            productUnitId: amoxil.tablet,
            quantity: 100,
          },
        ],
      });
    expect((await record(98)).status).toBe(200);
    expect((await as(app, counter, 'post', `/stock-counts/${count.id}/submit`).send({})).status).toBe(200);

    const unsigned = await as(app, manager, 'post', `/stock-counts/${count.id}/post`).send({});
    expect(unsigned.status).toBe(409);
    expect(unsigned.body.error).toMatchObject({ code: 'CONTROLLED_SIGN_OFF_REQUIRED', details: { lines: 1 } });

    const lines = await as(app, pharmacist, 'get', `/stock-counts/${count.id}/lines?controlled=true`);
    expect(lines.body.lines.map((line: { product: { id: string }; variance: number }) => line.variance)).toEqual([-2]);
    expect((await as(app, pharmacist, 'get', `/stock-counts/${count.id}`)).body.controlled).toEqual({
      lines: 1,
      variances: 1,
      signOff: null,
    });
    const noNote = await as(app, pharmacist, 'post', `/stock-counts/${count.id}/controlled-sign-off`).send({});
    expect(noNote.status).toBe(400);
    expect(noNote.body.error.details.issues[0].path).toEqual(['body', 'note']);
    expect(
      (await as(app, counter, 'post', `/stock-counts/${count.id}/controlled-sign-off`).send({ note: 'x' })).status,
    ).toBe(403);

    // Sent back for a recount: the sign-off goes with it.
    const signed = await as(app, pharmacist, 'post', `/stock-counts/${count.id}/controlled-sign-off`).send({
      note: 'Two tablets broken, destroyed in front of the manager',
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.controlled.signOff).toMatchObject({
      note: 'Two tablets broken, destroyed in front of the manager',
    });
    await as(app, manager, 'post', `/stock-counts/${count.id}/reopen`).send({ reason: 'Count the store again' });
    expect((await as(app, manager, 'get', `/stock-counts/${count.id}`)).body.controlled.signOff).toBeNull();
    await as(app, counter, 'post', `/stock-counts/${count.id}/submit`).send({});
    await as(app, pharmacist, 'post', `/stock-counts/${count.id}/controlled-sign-off`).send({
      note: 'Two tablets broken, destroyed in front of the manager',
    });
    const posted = await as(app, manager, 'post', `/stock-counts/${count.id}/post`).send({});
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);

    const page = (await register(pharmacist, since())).products[0]!;
    expect(page.entries.at(-1)).toMatchObject({
      kind: 'count',
      quantityOut: 2,
      balance: 98,
      reason: 'Two tablets broken, destroyed in front of the manager',
    });
    expect(page.closing).toBe(await held(mst.id));
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'stock_count.controlled_signed_off')
      .execute();
    expect(audit).toHaveLength(2);
  });

  it('needs no sign-off without controlled medicines, and none of a pharmacist when nothing differs', async () => {
    const plain = (await as(app, counter, 'post', '/stock-counts').send({ productIds: [amoxil.id] }))
      .body as StockCount;
    expect(plain.controlled.lines).toBe(0);
    const lot = await lotOf(amoxil.id);
    await as(app, counter, 'put', `/stock-counts/${plain.id}/lines`).send({
      lines: [{ lotId: lot, locationId: locations.sellable, productUnitId: amoxil.tablet, quantity: 100 }],
    });
    await as(app, counter, 'post', `/stock-counts/${plain.id}/submit`).send({});
    const nothing = await as(app, pharmacist, 'post', `/stock-counts/${plain.id}/controlled-sign-off`).send({});
    expect(nothing.status).toBe(400);
    expect((await as(app, manager, 'post', `/stock-counts/${plain.id}/post`).send({})).status).toBe(200);

    const exact = (await as(app, counter, 'post', '/stock-counts').send({ productIds: [mst.id] })).body as StockCount;
    await as(app, counter, 'put', `/stock-counts/${exact.id}/lines`).send({
      lines: [{ lotId: await lotOf(mst.id), locationId: locations.sellable, productUnitId: mst.tablet, quantity: 100 }],
    });
    await as(app, counter, 'post', `/stock-counts/${exact.id}/submit`).send({});
    const signed = await as(app, pharmacist, 'post', `/stock-counts/${exact.id}/controlled-sign-off`).send({});
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.controlled).toMatchObject({ variances: 0, signOff: { note: null } });
    const open = await as(app, pharmacist, 'post', `/stock-counts/${exact.id}/controlled-sign-off`).send({});
    expect(open.status).toBe(200);
  });
});
