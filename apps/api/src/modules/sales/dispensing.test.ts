import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type Prescription, type Sale } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { allergyCheckFor, noKnownAllergies } from '../../tests/allergies.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PASSWORD, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { getSale } from './sales.service.js';

/**
 * Dispensing a prescription at the sale (#112, FR-RX-4, R3–R4): prescription and controlled medicines are sold only
 * on a line that names an item of the sale's prescription, within its balance, verified by a pharmacist.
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
let managerId: string;
let manager: Signed;
let cashier: Signed;
let pharmacist: Signed;
let pharmacistId: string;
let cash: string;
let ids: { patient: string; patientWithId: string; prescriber: string; amoxicillin: string; morphine: string };
let amoxil: { id: string; tablet: string; strip: string };
let augmentin: { id: string; tablet: string; strip: string };
let mst: { id: string; tablet: string; strip: string };
let panadol: { id: string; tablet: string; strip: string };

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellable = setup.locations.find((location) => location.kind === 'sellable')!.id;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['catalog.manage', 'prices.change', 'patients.manage', 'day.close'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own', 'pos.void'] });
  cashier = await signIn(app, 'cashier');
  pharmacistId = await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'pos.void', 'rx.dispense', 'rx.controlled'],
    qualification: 'pharmacist',
  });
  pharmacist = await signIn(app, 'pharmacist');
  // Granted rx.dispense by a role, but a druggist: the qualification does not allow it.
  await addStaff(db, 'druggist', { branchIds: [branchId], permissions: ['rx.dispense'], qualification: 'druggist' });
  // A pharmacist who may dispense, but not controlled medicines.
  await addStaff(db, 'junior', { branchIds: [branchId], permissions: ['rx.dispense'], qualification: 'pharmacist' });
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
  /** A product sold by the tablet (5 birr) and the strip of 10 (45), with 100 tablets in stock. */
  const product = async (brandName: string, extra: Record<string, unknown>) => {
    const id = await created('/products', { brandName, categoryId, ...extra });
    const unit = async (nameEn: string, factor: number, price: string) => {
      const added = await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn, factor });
      await as(app, manager, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price });
      return added.body.id as string;
    };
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
    return { id, tablet: await unit('Tablet', 1, '5'), strip: await unit('Strip', 10, '45') };
  };
  amoxil = await product('Amoxil', { productClass: 'rx', genericId: ids.amoxicillin });
  augmentin = await product('Augmentin', { productClass: 'rx' });
  mst = await product('MST', { productClass: 'controlled', controlledSchedule: 'narcotic', genericId: ids.morphine });
  panadol = await product('Panadol', { productClass: 'otc' });

  for (const [who, name] of [
    [cashier, 'Till 1'],
    [pharmacist, 'Till 2'],
  ] as const) {
    const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name })).body.id as string;
    const res = await as(app, who, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
});

/** An ordinary prescription of 20 amoxicillin (any brand) with one refill, and 10 Augmentin. */
const prescribe = async (overrides: object = {}): Promise<Prescription> => {
  const res = await as(app, manager, 'post', '/prescriptions').send({
    patientId: ids.patient,
    prescriberId: ids.prescriber,
    issueDate: today(),
    kind: 'normal',
    items: [
      { genericId: ids.amoxicillin, quantity: 20, refills: 1 },
      { productId: augmentin.id, quantity: 10 },
    ],
    ...overrides,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Prescription;
};

type Line = { unitId: string; quantity: number; prescriptionItemId?: string };
const verifiedBy = (username: string) => ({ username, password: STAFF_PASSWORD });
const dispense = async (
  who: Signed,
  rx: Prescription | null,
  lines: Line[],
  extra: { verification?: object; idempotencyKey?: string; amount?: string } = {},
) => {
  const amount = extra.amount ?? `${lines.reduce((sum, line) => sum + line.quantity * 5, 0)}`;
  return as(app, who, 'post', '/sales').send({
    idempotencyKey: extra.idempotencyKey ?? randomUUID(),
    lines,
    payments: [{ methodId: cash, amount }],
    prescriptionId: rx?.id ?? null,
    ...(extra.verification ? { verification: extra.verification } : {}),
    // The allergy check has tests of its own (patients/allergyCheck.test.ts).
    ...(rx ? { allergyCheck: await allergyCheckFor(db, rx.id) } : {}),
  });
};
const reread = async (rx: Prescription) =>
  (await as(app, manager, 'get', `/prescriptions/${rx.id}`)).body as Prescription;
const saleCount = async () =>
  Number(
    (
      await db
        .selectFrom('sale')
        .select(sql<string>`count(*)`.as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

describe('dispensing a prescription at the sale', () => {
  it('sells a prescription medicine only on a line that dispenses a prescription item', async () => {
    const res = await dispense(cashier, null, [{ unitId: amoxil.tablet, quantity: 10 }]);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'PRESCRIPTION_REQUIRED', details: { line: 0, productClass: 'rx' } });

    const rx = await prescribe();
    const unlinked = await dispense(pharmacist, rx, [
      { unitId: amoxil.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id },
      { unitId: augmentin.tablet, quantity: 5 },
    ]);
    expect(unlinked.body.error).toMatchObject({ code: 'PRESCRIPTION_REQUIRED', details: { line: 1 } });

    const noPrescription = await as(app, cashier, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [{ unitId: amoxil.tablet, quantity: 1, prescriptionItemId: rx.items[0]!.id }],
      payments: [{ methodId: cash, amount: '5' }],
    });
    expect(noPrescription.status).toBe(400);
    expect(noPrescription.body.error.details.issues).toMatchObject([
      { path: ['body', 'lines', 0, 'prescriptionItemId'], message: 'Choose the prescription first' },
    ]);
    const nothingDispensed = await dispense(pharmacist, rx, [{ unitId: panadol.tablet, quantity: 1 }]);
    expect(nothingDispensed.status).toBe(400);
    expect(nothingDispensed.body.error.details.issues[0].path).toEqual(['body', 'prescriptionId']);
    expect(await saleCount()).toBe(0);
  });

  it("needs a pharmacist's verification, and records the prescription, the patient and who verified it", async () => {
    const rx = await prescribe();
    const lines = [
      { unitId: amoxil.strip, quantity: 1, prescriptionItemId: rx.items[0]!.id },
      { unitId: panadol.tablet, quantity: 2 },
    ];
    const asked = await dispense(cashier, rx, lines, { amount: '55' });
    expect(asked.status).toBe(403);
    expect(asked.body.error).toMatchObject({
      code: 'VERIFICATION_REQUIRED',
      details: { permission: 'rx.dispense', qualifications: ['pharmacist'] },
    });
    // A druggist granted rx.dispense by a role is not qualified to verify.
    const druggist = await dispense(cashier, rx, lines, { amount: '55', verification: verifiedBy('druggist') });
    expect(druggist.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'not_permitted' } });
    expect(await saleCount()).toBe(0);

    const res = await dispense(cashier, rx, lines, { amount: '55', verification: verifiedBy('pharmacist') });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sale = res.body as Sale;
    expect(sale.dispensing).toEqual({
      prescription: { id: rx.id, number: rx.number, kind: 'normal', serialNumber: null },
      patient: { id: ids.patient, code: rx.patient.code, fullName: 'Almaz Kebede' },
      prescriber: { id: ids.prescriber, fullName: 'Dr Dawit Haile', licenceNumber: 'MD-1234' },
      verifiedBy: { id: pharmacistId, name: 'pharmacist Bekele' },
      // The cashier does not see patients: the allergy check (#160) is not shown to them.
      allergyCheck: null,
    });
    // It is kept with the sale and charged to the pharmacist who verified it, not the cashier.
    const read = await getSale(db, branchId, sale.id, false, true);
    expect(read.dispensing!.allergyCheck).toEqual({
      status: 'no_known',
      recordAt: (await allergyCheckFor(db, rx.id)).recordSeen,
      warnings: [],
      override: null,
      checkedBy: { id: pharmacistId, name: 'pharmacist Bekele' },
      checkedAt: expect.any(String),
    });
    expect(sale.lines.map((line) => line.prescriptionItem)).toEqual([{ id: rx.items[0]!.id, lineNo: 1 }, null]);

    const after = await reread(rx);
    expect(after.state).toBe('partly_dispensed');
    expect(after.items.map((item) => [item.dispensedQuantity, item.balance])).toEqual([
      [10, 30],
      [0, 10],
    ]);
    const stored = await db
      .selectFrom('sale as s')
      .innerJoin('approval as a', 'a.id', 's.verification_approval_id')
      .select(['s.verified_by', 'a.permission_code', 'a.approved_by'])
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ verified_by: pharmacistId, permission_code: 'rx.dispense', approved_by: pharmacistId });
    const audit = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'sale.completed')
      .where('entity_id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(audit.data).toMatchObject({ prescription: rx.number, verifiedBy: pharmacistId });
  });

  it('lets a pharmacist verify their own sale, and replays a sale without dispensing twice', async () => {
    const rx = await prescribe();
    const key = randomUUID();
    const lines = [{ unitId: augmentin.tablet, quantity: 10, prescriptionItemId: rx.items[1]!.id }];
    const first = await dispense(pharmacist, rx, lines, { idempotencyKey: key });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((first.body as Sale).dispensing?.verifiedBy.id).toBe(pharmacistId);
    const again = await dispense(pharmacist, rx, lines, { idempotencyKey: key });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect((await reread(rx)).items[1]).toMatchObject({ dispensedQuantity: 10, balance: 0 });
    expect(await db.selectFrom('sale').select('verification_approval_id').executeTakeFirstOrThrow()).toEqual({
      verification_approval_id: null,
    });
  });

  it('gives the medicine prescribed, a brand of the generic or the product itself, within the balance', async () => {
    const rx = await prescribe();
    const [generic, product] = rx.items as [Prescription['items'][number], Prescription['items'][number]];
    const wrong = await dispense(pharmacist, rx, [
      { unitId: augmentin.tablet, quantity: 1, prescriptionItemId: generic.id },
    ]);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details.issues).toMatchObject([
      { path: ['body', 'lines', 0, 'prescriptionItemId'], message: 'Not the medicine prescribed on this item' },
    ]);
    const other = await prescribe();
    const foreign = await dispense(pharmacist, rx, [
      { unitId: augmentin.tablet, quantity: 1, prescriptionItemId: other.items[1]!.id },
    ]);
    expect(foreign.body.error.details.issues[0].message).toBe('Not an item of this prescription');

    // 20 with one refill: 40 tablets in all, in any units, over as many sales as it takes.
    const over = await dispense(
      pharmacist,
      rx,
      [
        { unitId: amoxil.strip, quantity: 3, prescriptionItemId: generic.id },
        { unitId: amoxil.tablet, quantity: 11, prescriptionItemId: generic.id },
      ],
      { amount: '190' },
    );
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({ code: 'PRESCRIPTION_BALANCE_EXCEEDED', details: { line: 1, balance: 40 } });
    expect(
      (
        await dispense(pharmacist, rx, [{ unitId: amoxil.strip, quantity: 2, prescriptionItemId: generic.id }], {
          amount: '90',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await dispense(
          pharmacist,
          rx,
          [
            { unitId: amoxil.strip, quantity: 2, prescriptionItemId: generic.id },
            { unitId: augmentin.strip, quantity: 1, prescriptionItemId: product.id },
          ],
          { amount: '135' },
        )
      ).status,
    ).toBe(201);
    const done = await reread(rx);
    expect(done.state).toBe('dispensed');
    const more = await dispense(pharmacist, rx, [
      { unitId: amoxil.tablet, quantity: 1, prescriptionItemId: generic.id },
    ]);
    expect(more.body.error).toMatchObject({ code: 'PRESCRIPTION_STATUS', details: { reason: 'dispensed' } });
  });

  it('refuses a cancelled or expired prescription', async () => {
    const rx = await prescribe();
    const line = [{ unitId: amoxil.tablet, quantity: 1, prescriptionItemId: rx.items[0]!.id }];
    await db
      .updateTable('prescription')
      .set({ issue_date: addDays(today(), -10), valid_until: addDays(today(), -1) })
      .where('id', '=', rx.id)
      .execute();
    expect((await dispense(pharmacist, rx, line)).body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
      details: { reason: 'expired', number: rx.number },
    });
    await as(app, manager, 'post', `/prescriptions/${rx.id}/cancel`).send({ reason: 'Entered twice' });
    expect((await dispense(pharmacist, rx, line)).body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
      details: { reason: 'cancelled' },
    });
  });
});

describe('controlled medicines', () => {
  const controlled = (patientId: string) =>
    prescribe({
      patientId,
      kind: 'controlled',
      serialNumber: 'cs-000123',
      items: [{ genericId: ids.morphine, quantity: 10 }],
    });

  it('are given only on a controlled prescription', async () => {
    const rx = await prescribe({ items: [{ genericId: ids.morphine, quantity: 10 }] });
    const res = await dispense(pharmacist, rx, [
      { unitId: mst.tablet, quantity: 1, prescriptionItemId: rx.items[0]!.id },
    ]);
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].message).toBe(
      'A controlled medicine is given only on a controlled-medicine prescription',
    );
  });

  it("need the patient's ID document and the prescriber's licence number (R4)", async () => {
    const rx = await controlled(ids.patient);
    const line = [{ unitId: mst.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id }];
    expect((await dispense(pharmacist, rx, line)).body.error).toMatchObject({
      code: 'CONTROLLED_DETAILS_MISSING',
      details: { missing: ['patientIdDocument'] },
    });
    await db.updateTable('prescriber').set({ licence_number: null }).where('id', '=', ids.prescriber).execute();
    expect((await dispense(pharmacist, rx, line)).body.error.details.missing).toEqual([
      'prescriberLicence',
      'patientIdDocument',
    ]);
    expect(await saleCount()).toBe(0);
  });

  it('are verified by a pharmacist allowed to dispense controlled medicines', async () => {
    const rx = await controlled(ids.patientWithId);
    const line = [{ unitId: mst.tablet, quantity: 10, prescriptionItemId: rx.items[0]!.id }];
    expect((await dispense(cashier, rx, line)).body.error).toMatchObject({
      code: 'VERIFICATION_REQUIRED',
      details: { permission: 'rx.controlled' },
    });
    expect((await dispense(cashier, rx, line, { verification: verifiedBy('junior') })).body.error).toMatchObject({
      code: 'APPROVAL_FAILED',
      details: { reason: 'not_permitted' },
    });
    const res = await dispense(cashier, rx, line, { verification: verifiedBy('pharmacist') });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Sale).dispensing?.prescription).toMatchObject({
      kind: 'controlled',
      serialNumber: 'CS-000123',
    });
    expect((await reread(rx)).state).toBe('dispensed');
  });
});

describe('a void', () => {
  it('gives back what the sale dispensed; the prescription is then kept as it is', async () => {
    const rx = await prescribe();
    const sale = (
      await dispense(pharmacist, rx, [{ unitId: amoxil.strip, quantity: 2, prescriptionItemId: rx.items[0]!.id }], {
        amount: '90',
      })
    ).body as Sale;
    expect((await reread(rx)).items[0]).toMatchObject({ dispensedQuantity: 20, balance: 20 });
    const voided = await as(app, pharmacist, 'post', `/sales/${sale.id}/void`).send({ reason: 'Wrong patient' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    const after = await reread(rx);
    expect(after.state).toBe('open');
    expect(after.items[0]).toMatchObject({ dispensedQuantity: 0, balance: 40 });

    const correction = await as(app, manager, 'put', `/prescriptions/${rx.id}`).send({
      patientId: ids.patient,
      prescriberId: ids.prescriber,
      issueDate: today(),
      kind: 'normal',
      items: [{ genericId: ids.amoxicillin, quantity: 30 }],
    });
    expect(correction.body.error).toMatchObject({
      code: 'PRESCRIPTION_STATUS',
      details: { reason: 'dispensing_started' },
    });
  });
});

describe('migration 0036', () => {
  it('keeps a dispensing sale verified and its lines on its own prescription', async () => {
    const rx = await prescribe();
    const other = await prescribe();
    // Sales are never changed: the rules are proved in a transaction that inserts one and is rolled back.
    const insert = (prescriptionId: string | null, verifiedBy: string | null, itemId: string | null) =>
      pgErrorCode(
        owner.db.transaction().execute(async (tx) => {
          const shift = await tx.selectFrom('shift').select('id').executeTakeFirstOrThrow();
          const saleId = randomUUID();
          await tx
            .insertInto('sale')
            .values({
              id: saleId,
              number: `T-${saleId}`,
              branch_id: branchId,
              shift_id: shift.id,
              business_date: today(),
              subtotal: '5',
              tax_total: '0',
              rounding: '0',
              total: '5',
              idempotency_key: randomUUID(),
              request_hash: '0'.repeat(64),
              created_by: pharmacistId,
              prescription_id: prescriptionId,
              verified_by: verifiedBy,
            })
            .execute();
          await tx
            .insertInto('sale_line')
            .values({
              sale_id: saleId,
              line_no: 1,
              product_id: augmentin.id,
              product_unit_id: augmentin.tablet,
              quantity: 1,
              base_quantity: 1,
              unit_price: '5',
              tax_category: 'exempt',
              tax_rate: '0',
              tax_amount: '0',
              line_total: '5',
              prescription_item_id: itemId,
            })
            .execute();
          await sql`SET CONSTRAINTS sale_dispenses_its_prescription IMMEDIATE`.execute(tx);
          throw new Error('rolled back');
        }),
      );
    expect(await insert(rx.id, null, rx.items[1]!.id)).toBe('23514');
    expect(await insert(null, pharmacistId, null)).toBe('23514');
    expect(await insert(rx.id, pharmacistId, other.items[1]!.id)).toBe('23514');
    expect(await insert(rx.id, pharmacistId, null)).toBe('23514');
  });
});
