import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type DispensingOrder, type Prescription, type Sale } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { allergyCheckFor, noKnownAllergies } from '../../tests/allergies.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * The two-step counter (#113, ADR-0007 point 1): a technician prepares a dispensing order, a pharmacist verifies it,
 * and a cashier takes payment, which completes the sale. The prescription rules of the sale (#112) apply unchanged.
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
let technician: Signed;
let technicianId: string;
let pharmacist: Signed;
let pharmacistId: string;
let cashier: Signed;
let druggist: Signed;
let junior: Signed;
let cash: string;
let ids: { patient: string; patientWithId: string; prescriber: string; amoxicillin: string; morphine: string };
let amoxil: { id: string; tablet: string };
let mst: { id: string; tablet: string };
let panadol: { id: string; tablet: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

const twoSteps = async () => {
  const res = await as(app, manager, 'put', '/settings/pos.counter_mode').send({
    scope: 'organization',
    value: 'two_step',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};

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
  technicianId = await addStaff(db, 'technician', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'patients.view'],
    qualification: 'druggist',
  });
  technician = await signIn(app, 'technician');
  pharmacistId = await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['rx.dispense', 'rx.controlled', 'patients.view'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  cashier = await signIn(app, 'cashier');
  // Granted rx.dispense by a role, but a druggist: the qualification does not allow it.
  await addStaff(db, 'druggist', { branchIds: [branchId], permissions: ['rx.dispense'], qualification: 'druggist' });
  druggist = await signIn(app, 'druggist');
  // A pharmacist who may dispense, but not controlled medicines.
  await addStaff(db, 'junior', { branchIds: [branchId], permissions: ['rx.dispense'], qualification: 'pharmacist' });
  junior = await signIn(app, 'junior');
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;

  const created = async (path: string, body: object) => {
    const res = await as(app, manager, 'post', path).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  const generic = async (innName: string) =>
    (await db.insertInto('generic').values({ inn_name: innName }).returning('id').executeTakeFirstOrThrow()).id;
  ids = {
    patient: await created('/patients', { fullName: 'Almaz Kebede', sex: 'female', ageYears: 34 }),
    patientWithId: await created('/patients', {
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
    amoxicillin: await generic('Amoxicillin'),
    morphine: await generic('Morphine'),
  };
  for (const patient of [ids.patient, ids.patientWithId]) await noKnownAllergies(db, patient, managerId);
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  /** A product sold by the tablet at 5 birr, with 100 tablets in stock. */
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
  mst = await product('MST', { productClass: 'controlled', controlledSchedule: 'narcotic', genericId: ids.morphine });
  panadol = await product('Panadol', { productClass: 'otc' });

  const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Cash desk' })).body.id as string;
  const shift = await as(app, cashier, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
  expect(shift.status, JSON.stringify(shift.body)).toBe(201);
});

/** An ordinary prescription of 20 amoxicillin (any brand) with one refill: 40 tablets in all. */
const prescribe = async (overrides: object = {}): Promise<Prescription> => {
  const res = await as(app, manager, 'post', '/prescriptions').send({
    patientId: ids.patient,
    prescriberId: ids.prescriber,
    issueDate: today(),
    kind: 'normal',
    items: [{ genericId: ids.amoxicillin, quantity: 20, refills: 1 }],
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};

type Line = { unitId: string; quantity: number; prescriptionItemId?: string };
const prepare = (rx: Prescription | null, lines: Line[], who = technician) =>
  as(app, who, 'post', '/dispensing-orders').send({ prescriptionId: rx?.id ?? null, lines, note: 'Waiting outside' });
const prepared = async (rx: Prescription | null, lines: Line[]) => {
  const res = await prepare(rx, lines);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as DispensingOrder;
};
// The allergy check has tests of its own (patients/allergyCheck.test.ts).
const verify = async (order: DispensingOrder, who = pharmacist, counsellingNote?: string) =>
  as(app, who, 'post', `/dispensing-orders/${order.id}/verify`).send({
    counsellingNote,
    ...(order.prescription ? { allergyCheck: await allergyCheckFor(db, order.prescription.id) } : {}),
  });
const pay = (order: DispensingOrder, amount: string, idempotencyKey = randomUUID()) =>
  as(app, cashier, 'post', `/dispensing-orders/${order.id}/pay`).send({
    idempotencyKey,
    payments: [{ methodId: cash, amount }],
  });
const reread = async (rx: Prescription) =>
  (await as(app, manager, 'get', `/prescriptions/${rx.id}`)).body as Prescription;
const count = async (table: 'sale' | 'dispensing_order') =>
  Number(
    (
      await db
        .selectFrom(table)
        .select(sql<string>`count(*)`.as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

describe('the counter mode', () => {
  it('has dispensing orders only in two steps, and then dispenses a prescription only through one', async () => {
    const rx = await prescribe();
    const line = { unitId: amoxil.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id };
    const oneStep = await prepare(rx, [line]);
    expect(oneStep.status).toBe(409);
    expect(oneStep.body.error).toMatchObject({ code: 'COUNTER_MODE', details: { mode: 'single_step' } });
    expect((await as(app, cashier, 'get', '/counter/settings')).body.counterMode).toBe('single_step');

    await twoSteps();
    expect((await as(app, cashier, 'get', '/counter/settings')).body.counterMode).toBe('two_step');
    const atCounter = await as(app, cashier, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [line],
      payments: [{ methodId: cash, amount: '50' }],
      prescriptionId: rx.id,
    });
    expect(atCounter.status).toBe(409);
    expect(atCounter.body.error).toMatchObject({ code: 'COUNTER_MODE', details: { mode: 'two_step' } });
    // Over-the-counter goods are still sold at the counter.
    const otc = await as(app, cashier, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [{ unitId: panadol.tablet, quantity: 2 }],
      payments: [{ methodId: cash, amount: '10' }],
    });
    expect(otc.status, JSON.stringify(otc.body)).toBe(201);
  });
});

describe('a dispensing order', () => {
  beforeEach(twoSteps);

  it('is prepared by a technician, verified by a pharmacist and paid by a cashier, which completes the sale', async () => {
    const rx = await prescribe();
    const order = await prepared(rx, [
      { unitId: amoxil.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id },
      { unitId: panadol.tablet, quantity: 2 },
    ]);
    expect(order).toMatchObject({
      number: expect.stringMatching(/^B01-DO-\d{4}-000001$/),
      status: 'open',
      note: 'Waiting outside',
      prescription: { id: rx.id, number: rx.number, kind: 'normal' },
      patient: { id: ids.patient, fullName: 'Almaz Kebede' },
      controlled: false,
      lineCount: 2,
      preparedBy: { id: technicianId },
      verifiedBy: null,
      sale: null,
    });
    expect(order.lines.map((line) => [line.product.brandName, line.quantity, line.prescriptionItem?.lineNo])).toEqual([
      ['Amoxil', 10, 1],
      ['Panadol', 2, undefined],
    ]);
    // Nothing is reserved or dispensed yet.
    expect((await reread(rx)).items[0]!.dispensedQuantity).toBe(0);

    // A cashier, who may not read patient records, sees the order without the patient.
    const atDesk = (await as(app, cashier, 'get', `/dispensing-orders/${order.id}`)).body as DispensingOrder;
    expect(atDesk.patient).toBeNull();
    expect(atDesk.prescription?.number).toBe(rx.number);

    const early = await pay(order, '60');
    expect(early.status).toBe(409);
    expect(early.body.error).toMatchObject({ code: 'DISPENSING_ORDER_STATUS', details: { status: 'open' } });
    expect((await verify(order, cashier)).body.error).toMatchObject({ code: 'FORBIDDEN' });
    expect((await verify(order, druggist)).body.error).toMatchObject({ code: 'QUALIFICATION_REQUIRED' });

    const verified = await verify(order, pharmacist, 'Take with food, three times a day');
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body).toMatchObject({
      status: 'verified',
      verifiedBy: { id: pharmacistId, name: 'pharmacist Bekele' },
      counsellingNote: 'Take with food, three times a day',
    });
    expect((await verify(order)).body.error).toMatchObject({
      code: 'DISPENSING_ORDER_STATUS',
      details: { status: 'verified' },
    });

    const key = randomUUID();
    const paid = await pay(order, '60', key);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const sale = paid.body as Sale;
    expect(sale.total).toBe('60.00');
    expect(sale.dispensing).toMatchObject({
      prescription: { id: rx.id },
      patient: { id: ids.patient },
      verifiedBy: { id: pharmacistId },
    });
    expect(sale.lines.map((line) => line.prescriptionItem?.lineNo ?? null)).toEqual([1, null]);
    expect((await reread(rx)).items[0]!.dispensedQuantity).toBe(10);
    const after = (await as(app, pharmacist, 'get', `/dispensing-orders/${order.id}`)).body as DispensingOrder;
    expect(after).toMatchObject({ status: 'paid', sale: { id: sale.id, number: sale.number } });

    // The same payment sent again returns the same sale; another is refused.
    const replayed = await pay(order, '60', key);
    expect(replayed.status).toBe(200);
    expect(replayed.body.id).toBe(sale.id);
    expect((await pay(order, '60')).body.error).toMatchObject({
      code: 'DISPENSING_ORDER_STATUS',
      details: { status: 'paid' },
    });
    expect(await count('sale')).toBe(1);

    const audit = await db
      .selectFrom('audit_event')
      .select(['action', 'data'])
      .where('entity_id', 'in', [order.id, sale.id])
      .orderBy('occurred_at')
      .execute();
    expect(audit.map((event) => event.action)).toEqual([
      'dispensing_order.prepared',
      'dispensing_order.verified',
      'sale.completed',
    ]);
    expect(audit[2]!.data).toMatchObject({ dispensingOrder: order.number, verifiedBy: pharmacistId });
    const verification = await db
      .selectFrom('sale')
      .select(['verified_by', 'verification_approval_id'])
      .where('id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(verification).toEqual({ verified_by: pharmacistId, verification_approval_id: null });
  });

  it('is checked by the rules of the sale when it is prepared, verified and paid', async () => {
    const rx = await prescribe();
    const item = rx.items[0]!.id;
    const unlinked = await prepare(rx, [
      { unitId: amoxil.tablet, quantity: 5, prescriptionItemId: item },
      { unitId: amoxil.tablet, quantity: 5 },
    ]);
    expect(unlinked.status).toBe(409);
    expect(unlinked.body.error).toMatchObject({ code: 'PRESCRIPTION_REQUIRED', details: { line: 1 } });
    const tooMuch = await prepare(rx, [{ unitId: amoxil.tablet, quantity: 41, prescriptionItemId: item }]);
    expect(tooMuch.body.error).toMatchObject({ code: 'PRESCRIPTION_BALANCE_EXCEEDED', details: { balance: 40 } });
    const notTheMedicine = await prepare(rx, [{ unitId: mst.tablet, quantity: 1, prescriptionItemId: item }]);
    expect(notTheMedicine.status).toBe(400);
    expect(await count('dispensing_order')).toBe(0);

    // An order reserves nothing: two orders may each ask for most of the balance.
    const first = await prepared(rx, [{ unitId: amoxil.tablet, quantity: 30, prescriptionItemId: item }]);
    const second = await prepared(rx, [{ unitId: amoxil.tablet, quantity: 30, prescriptionItemId: item }]);
    expect((await verify(first)).status).toBe(200);
    expect((await verify(second)).status).toBe(200);
    expect((await pay(first, '150')).status).toBe(201);
    const late = await pay(second, '150');
    expect(late.status).toBe(409);
    expect(late.body.error).toMatchObject({ code: 'PRESCRIPTION_BALANCE_EXCEEDED', details: { balance: 10 } });
    expect(await count('sale')).toBe(1);
    expect((await as(app, cashier, 'get', `/dispensing-orders/${second.id}`)).body.status).toBe('verified');

    const cancelled = await as(app, cashier, 'post', `/dispensing-orders/${second.id}/cancel`).send({
      reason: 'Only 10 tablets left on the prescription',
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.cancelled).toMatchObject({ reason: 'Only 10 tablets left on the prescription' });
    expect((await pay(second, '150')).body.error).toMatchObject({
      code: 'DISPENSING_ORDER_STATUS',
      details: { status: 'cancelled' },
    });
    const again = await as(app, technician, 'post', `/dispensing-orders/${second.id}/cancel`).send({ reason: 'Again' });
    expect(again.body.error).toMatchObject({ code: 'DISPENSING_ORDER_STATUS' });

    // The prescription is checked again at verification: one cancelled meanwhile is refused.
    const third = await prepared(rx, [{ unitId: amoxil.tablet, quantity: 5, prescriptionItemId: item }]);
    await as(app, manager, 'post', `/prescriptions/${rx.id}/cancel`).send({ reason: 'Written in error' });
    expect((await verify(third)).body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
      details: { reason: 'cancelled' },
    });
  });

  it('with a controlled medicine is verified only by a pharmacist granted rx.controlled', async () => {
    const rx = await prescribe({
      patientId: ids.patientWithId,
      kind: 'controlled',
      serialNumber: 'CS-000123',
      items: [{ genericId: ids.morphine, quantity: 10 }],
    });
    const order = await prepared(rx, [{ unitId: mst.tablet, quantity: 4, prescriptionItemId: rx.items[0]!.id }]);
    expect(order.controlled).toBe(true);
    const refused = await verify(order, junior);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'rx.controlled' } });
    expect((await verify(order, pharmacist)).status).toBe(200);
    const paid = await pay(order, '20');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect((paid.body as Sale).dispensing?.prescription).toMatchObject({ kind: 'controlled' });
  });

  it('that dispenses no prescription has nothing to verify: it is paid open', async () => {
    const order = await prepared(null, [{ unitId: panadol.tablet, quantity: 3 }]);
    expect(order.prescription).toBeNull();
    expect((await verify(order)).body.error).toMatchObject({
      code: 'DISPENSING_ORDER_STATUS',
      details: { status: 'open' },
    });
    const paid = await pay(order, '15');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect((paid.body as Sale).dispensing).toBeNull();
  });

  it('is listed newest first, by status and search; the patient is found only by those who may see them', async () => {
    const rx = await prescribe();
    const withRx = await prepared(rx, [{ unitId: amoxil.tablet, quantity: 2, prescriptionItemId: rx.items[0]!.id }]);
    const plain = await prepared(null, [{ unitId: panadol.tablet, quantity: 1 }]);
    const list = (who: Signed, query: string) => as(app, who, 'get', `/dispensing-orders?${query}`);

    const all = await list(pharmacist, '');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    expect(all.body.orders.map((order: DispensingOrder) => order.id)).toEqual([plain.id, withRx.id]);
    expect((await list(pharmacist, 'search=almaz')).body.orders.map((o: DispensingOrder) => o.id)).toEqual([withRx.id]);
    expect((await list(cashier, 'search=almaz')).body.total).toBe(0);
    expect((await list(cashier, `search=${withRx.number}`)).body.orders[0].patient).toBeNull();
    expect((await list(cashier, `search=${rx.number}`)).body.total).toBe(1);
    await verify(withRx);
    expect((await list(cashier, 'status=verified')).body.orders.map((o: DispensingOrder) => o.id)).toEqual([withRx.id]);
    expect((await list(junior, 'status=open&pageSize=1')).body).toMatchObject({ total: 1 });
    // The cash desk lists what it may take payment for: verified, or open with no prescription.
    const payable = async (value: string) =>
      (await list(cashier, `payable=${value}`)).body.orders.map((o: DispensingOrder) => o.id);
    expect(await payable('true')).toEqual([plain.id, withRx.id]);
    await prepared(rx, [{ unitId: amoxil.tablet, quantity: 1, prescriptionItemId: rx.items[0]!.id }]);
    expect(await payable('true')).toEqual([plain.id, withRx.id]);
    expect(await payable('false')).toHaveLength(1);
    expect((await as(app, manager, 'get', '/dispensing-orders')).status).toBe(403);
  });
});

describe('migration 0037', () => {
  it('keeps an order verified only with a prescription, paid only with its sale, and its lines on its prescription', async () => {
    const rx = await prescribe();
    const other = await prescribe();
    const insert = (row: Record<string, unknown>, itemId: string | null) =>
      pgErrorCode(
        owner.db.transaction().execute(async (tx) => {
          const id = randomUUID();
          await tx
            .insertInto('dispensing_order')
            .values({
              id,
              number: `T-${id}`,
              branch_id: branchId,
              prepared_by: technicianId,
              prescription_id: rx.id,
              ...row,
            })
            .execute();
          await tx
            .insertInto('dispensing_order_line')
            .values({
              dispensing_order_id: id,
              line_no: 1,
              product_unit_id: amoxil.tablet,
              quantity: 1,
              prescription_item_id: itemId,
            })
            .execute();
          await sql`SET CONSTRAINTS dispensing_order_dispenses_its_prescription IMMEDIATE`.execute(tx);
          throw new Error('rolled back');
        }),
      );
    const item = rx.items[0]!.id;
    expect(await insert({}, item)).toBeUndefined();
    expect(await insert({ status: 'verified' }, item)).toBe('23514');
    expect(await insert({ prescription_id: null, verified_by: pharmacistId, verified_at: new Date() }, null)).toBe(
      '23514',
    );
    expect(await insert({ status: 'paid', prescription_id: null }, null)).toBe('23514');
    expect(await insert({ status: 'cancelled' }, item)).toBe('23514');
    expect(await insert({}, other.items[0]!.id)).toBe('23514');
    expect(await insert({}, null)).toBe('23514');
  });
});
