import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type CustomerPayment, type Sale } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let managerId: string;
let manager: Signed;
let finance: Signed;
let seller: Signed;
let almaz: Signed;
let kebede: Signed;
let auditor: Signed;
let methods: Record<string, string>;
let clinic: { id: string; code: string };
let strip: string;
let sellerShift: string;
let mark: string;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000c1';

const openShift = async (who: Signed, drawerName: string, openingFloat = '100') => {
  const drawerId = (await as(app, manager, 'post', '/cash-drawers').send({ name: drawerName })).body.id as string;
  const res = await as(app, who, 'post', '/shifts').send({ drawerId, openingFloat });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};

/** A credit sale of `strips` strips of 45 birr to the clinic, by the seller. */
const creditSale = async (strips: number) => {
  const res = await as(app, seller, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    customerId: clinic.id,
    lines: [{ unitId: strip, quantity: strips }],
    payments: [{ methodId: methods.CREDIT, amount: String(45 * strips) }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Sale;
};

const pay = (who: Signed, body: Record<string, unknown>) =>
  as(app, who, 'post', '/customer-payments').send({
    idempotencyKey: randomUUID(),
    customerId: clinic.id,
    methodId: methods.CASH,
    ...body,
  });

const creditOf = async () => (await as(app, finance, 'get', `/customers/${clinic.id}/credit`)).body;
const openSales = async () => (await as(app, finance, 'get', `/customers/${clinic.id}/open-sales`)).body;
const shiftOf = async (id: string) => (await as(app, manager, 'get', `/shifts/${id}`)).body;

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('action', '=', action)
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const closeDay = (date: string) =>
  db.insertInto('day_close').values({ branch_id: branchId, business_date: date, closed_by: managerId }).execute();

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  const sellable = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['day.close', 'catalog.manage', 'prices.change'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage', 'shift.own'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'seller', { branchIds: [branchId], permissions: ['pos.sell', 'pos.void', 'shift.own'] });
  seller = await signIn(app, 'seller');
  await addStaff(db, 'almaz', { branchIds: [branchId], roles: ['cashier'] });
  almaz = await signIn(app, 'almaz');
  await addStaff(db, 'kebede', { branchIds: [branchId], roles: ['cashier'] });
  kebede = await signIn(app, 'kebede');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  methods = Object.fromEntries(
    (await db.selectFrom('payment_method').select(['code', 'id']).execute()).map((m) => [m.code, m.id]),
  );

  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = await as(app, manager, 'post', '/products').send({
    brandName: 'Panadol',
    categoryId,
    productClass: 'otc',
  });
  expect(product.status, JSON.stringify(product.body)).toBe(201);
  const productId = product.body.id as string;
  await as(app, manager, 'post', `/products/${productId}/units`).send({
    nameEn: 'Tablet',
    factor: 1,
    isSellable: true,
  });
  const unit = await as(app, manager, 'post', `/products/${productId}/units`).send({
    nameEn: 'Strip',
    factor: 10,
    isSellable: true,
  });
  expect(unit.status, JSON.stringify(unit.body)).toBe(201);
  strip = unit.body.id;
  await as(app, manager, 'post', `/products/${productId}/units/${strip}/prices`).send({ price: '45' });
  await withTransaction(db, (tx) =>
    receiveStock(tx, {
      branchId,
      businessDate: addDays(today(), -60),
      docType: 'OPN',
      docId: OPENING,
      source: 'opening',
      movementType: 'opening',
      userId: managerId,
      lines: [
        {
          productId,
          batchNo: 'A',
          expiry: { date: addDays(today(), 400), precision: 'day' },
          mfgDate: null,
          locationId: sellable,
          baseQuantity: 1000,
          unitCost: '2',
        },
      ],
    }),
  );
  const created = await as(app, finance, 'post', '/customers').send({ name: 'Bole Clinic', creditLimit: '1000' });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  clinic = created.body;
  sellerShift = await openShift(seller, 'Till 1');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

describe('customer payments', () => {
  it('are allocated to the oldest sales first; the balance, open sales and statement follow', async () => {
    const first = await creditSale(2); // 90
    const second = await creditSale(1); // 45
    expect(await creditOf()).toMatchObject({ balance: '135.00', available: '865.00' });

    const res = await pay(finance, { methodId: methods.BANK, amount: '100', reference: 'FT2601 9988', payer: 'Abebe' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const payment = res.body as CustomerPayment;
    expect(payment.number).toMatch(/-CPY-\d{4}-000001$/);
    expect(payment).toMatchObject({
      paymentDate: today(),
      customer: { id: clinic.id, code: clinic.code },
      method: { code: 'BANK', kind: 'bank_transfer' },
      reference: 'FT2601 9988',
      payer: 'Abebe',
      amount: '100.00',
      unallocated: '0.00',
      status: 'posted',
      shift: null,
      customerBalance: '35.00',
    });
    expect(payment.allocations.map((a) => [a.saleNumber, a.amount, a.counts])).toEqual([
      [first.number, '90.00', true],
      [second.number, '10.00', true],
    ]);
    expect(await creditOf()).toMatchObject({ balance: '35.00', available: '965.00' });
    expect(await openSales()).toMatchObject({
      balance: '35.00',
      onAccount: '0.00',
      sales: [{ number: second.number, credit: '45.00', paid: '10.00', owed: '35.00', dueDate: addDays(today(), 30) }],
    });
    const statement = (await as(app, finance, 'get', `/customers/${clinic.id}/statement`)).body;
    expect(
      statement.entries.map((e: { type: string; amount: string; balance: string }) => [e.type, e.amount, e.balance]),
    ).toEqual([
      ['sale', '90.00', '90.00'],
      ['sale', '45.00', '135.00'],
      ['payment', '-100.00', '35.00'],
    ]);
    expect(statement.entries[2]).toMatchObject({ number: payment.number, saleNumber: null });
    expect(await auditOf('customer_payment.received')).toEqual([
      {
        entity_id: payment.id,
        data: expect.objectContaining({ number: payment.number, method: 'BANK', amount: '100.00' }),
      },
    ]);

    // Never more than is owed.
    const over = await pay(finance, { amount: '35.01' });
    expect([over.status, over.body.error?.code, over.body.error?.details?.balance]).toEqual([
      409,
      'PAYMENT_EXCEEDS_BALANCE',
      '35.00',
    ]);
  });

  it('take a reference where the method needs one, once in its register shared with sales (#122)', async () => {
    await creditSale(4);
    const missing = await pay(finance, { methodId: methods.TELEBIRR, amount: '10' });
    expect([missing.status, missing.body.error?.details?.issues?.[0]?.path]).toEqual([400, ['body', 'reference']]);
    expect((await pay(finance, { amount: '10', reference: 'R1' })).status).toBe(400); // cash takes none
    expect((await pay(finance, { methodId: methods.CREDIT, amount: '10' })).status).toBe(400);
    expect(
      (await pay(finance, { amount: '10', intoDrawer: true, methodId: methods.TELEBIRR, reference: 'X' })).status,
    ).toBe(400);

    // A telebirr id a sale took is not taken again by a payment.
    const sold = await as(app, seller, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [{ unitId: strip, quantity: 1 }],
      payments: [{ methodId: methods.TELEBIRR, amount: '45', reference: 'TB777' }],
    });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const reused = await pay(finance, { methodId: methods.TELEBIRR, amount: '10', reference: 'tb 777' });
    expect([reused.status, reused.body.error?.code]).toEqual([409, 'PAYMENT_REFERENCE_USED']);
    expect(reused.body.error.details).toMatchObject({ document: { type: 'sale', number: sold.body.number } });

    const cheque = await pay(finance, { methodId: methods.CHEQUE, amount: '10', reference: 'CBE 000123' });
    expect(cheque.status, JSON.stringify(cheque.body)).toBe(201);
    expect(cheque.body.method).toMatchObject({ code: 'CHEQUE', kind: 'cheque' });
    const twice = await pay(finance, { methodId: methods.CHEQUE, amount: '10', reference: 'CBE000123' });
    expect(twice.body.error?.details).toMatchObject({ document: { type: 'customer_payment' } });

    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'], pin: true });
    const approved = await pay(finance, {
      methodId: methods.CHEQUE,
      amount: '10',
      reference: 'CBE000123',
      referenceApproval: { username: 'boss', pin: STAFF_PIN, reason: 'Cheque re-presented' },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
  });

  it('keep what is not allocated on account, to allocate later; allocations stay within what is owed', async () => {
    const first = await creditSale(2); // 90
    const second = await creditSale(2); // 90
    const kept = await pay(finance, { amount: '120', allocations: [] });
    expect(kept.status, JSON.stringify(kept.body)).toBe(201);
    expect(kept.body).toMatchObject({ unallocated: '120.00', allocations: [], customerBalance: '60.00' });
    expect(await openSales()).toMatchObject({ balance: '60.00', onAccount: '120.00' });
    expect((await openSales()).sales.map((s: { owed: string }) => s.owed)).toEqual(['90.00', '90.00']);

    const allocate = (allocations: unknown) =>
      as(app, finance, 'post', `/customer-payments/${kept.body.id}/allocations`).send({ allocations });
    const tooMuch = await allocate([{ saleId: second.id, amount: '90.01' }]);
    expect([tooMuch.status, tooMuch.body.error?.code, tooMuch.body.error?.details?.owed]).toEqual([
      409,
      'PAYMENT_EXCEEDS_BALANCE',
      '90.00',
    ]);
    expect((await allocate([{ saleId: randomUUID(), amount: '1' }])).status).toBe(400);
    const chosen = await allocate([{ saleId: second.id, amount: '50' }]);
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    expect(chosen.body).toMatchObject({ unallocated: '70.00' });
    const rest = await allocate(null);
    expect(rest.body.unallocated).toBe('0.00');
    expect(rest.body.allocations.map((a: { saleNumber: string; amount: string }) => [a.saleNumber, a.amount])).toEqual([
      [second.number, '50.00'],
      [first.number, '70.00'],
    ]);
    const nothing = await allocate(null);
    expect([nothing.status, nothing.body.error?.details?.issues?.[0]?.message]).toEqual([400, 'Nothing to allocate']);
    expect((await auditOf('customer_payment.allocated')).length).toBe(2);
    expect((await as(app, almaz, 'post', `/customer-payments/${kept.body.id}/allocations`).send({})).status).toBe(403);
  });

  it('sent again with the same key are taken once; the key with another request is refused (#186)', async () => {
    await creditSale(4); // 180
    const shiftId = await openShift(almaz, 'Till 2', '200');
    const count = async () =>
      Number(
        (
          await db
            .selectFrom('customer_payment')
            .select((p) => p.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const cash = { idempotencyKey: randomUUID(), amount: '50' };

    const first = await pay(almaz, cash);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await pay(almaz, cash);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, number: first.body.number });
    expect(await count()).toBe(1);
    expect(await creditOf()).toMatchObject({ balance: '130.00' });
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '50.00', expectedCash: '250.00' });

    // Two presses at once wait for each other: one payment.
    const pressed = { idempotencyKey: randomUUID(), amount: '20' };
    const [a, b] = await Promise.all([pay(almaz, pressed), pay(almaz, pressed)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await count()).toBe(2);
    expect(await creditOf()).toMatchObject({ balance: '110.00' });
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '70.00' });

    const reused = await pay(almaz, { ...cash, amount: '60' });
    expect([reused.status, reused.body.error?.code, reused.body.error?.details]).toEqual([
      409,
      'IDEMPOTENCY_KEY_REUSED',
      { number: first.body.number },
    ]);
    expect((await pay(almaz, { amount: '10', idempotencyKey: undefined })).status).toBe(400);

    // A telebirr payment sent again takes its reference once, and needs no approval for it.
    const mobile = { idempotencyKey: randomUUID(), methodId: methods.TELEBIRR, amount: '30', reference: 'TB-186' };
    expect((await pay(almaz, mobile)).status).toBe(201);
    expect((await pay(almaz, mobile)).status).toBe(200);
    expect(await count()).toBe(3);
    expect(await creditOf()).toMatchObject({ balance: '80.00' });
  });

  it('at the counter go into the seller’s open shift; a void while it is open takes the cash out', async () => {
    await creditSale(4); // 180
    const noShift = await pay(almaz, { amount: '50' });
    expect([noShift.status, noShift.body.error?.code]).toEqual([409, 'SHIFT_NOT_OPEN']);
    const shiftId = await openShift(almaz, 'Till 2', '200');
    const backDated = await pay(almaz, { amount: '50', paymentDate: addDays(today(), -1) });
    expect([backDated.status, backDated.body.error?.code]).toEqual([403, 'FORBIDDEN']);

    const res = await pay(almaz, { amount: '50', payer: '0911 223344' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ shift: { id: shiftId }, customerBalance: '130.00' });
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '50.00', expectedCash: '250.00' });
    // A telebirr payment at the counter belongs to the shift but not to its drawer.
    const mobile = await pay(almaz, { methodId: methods.TELEBIRR, amount: '30', reference: 'TB-1' });
    expect(mobile.body).toMatchObject({ shift: { id: shiftId } });
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '50.00', expectedCash: '250.00' });

    // Sellers see the payments they took, not the list or another's.
    expect((await as(app, almaz, 'get', `/customer-payments/${res.body.id}`)).status).toBe(200);
    expect((await as(app, kebede, 'get', `/customer-payments/${res.body.id}`)).status).toBe(404);
    expect((await as(app, almaz, 'get', '/customer-payments')).status).toBe(403);
    expect((await as(app, almaz, 'post', `/customer-payments/${res.body.id}/void`).send({ reason: 'x' })).status).toBe(
      403,
    );

    const voided = await as(app, finance, 'post', `/customer-payments/${res.body.id}/void`).send({
      reason: 'Counted twice',
    });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toMatchObject({
      status: 'voided',
      voidReason: 'Counted twice',
      voidDate: today(),
      unallocated: '0.00',
      customerBalance: '150.00',
    });
    expect(voided.body.allocations.every((a: { counts: boolean }) => !a.counts)).toBe(true);
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '0.00', expectedCash: '200.00' });
    expect((await auditOf('customer_payment.voided'))[0]?.data).toMatchObject({ cashTakenOut: true });
    const statement = (await as(app, finance, 'get', `/customers/${clinic.id}/statement`)).body;
    expect(statement.entries.map((e: { type: string; amount: string }) => [e.type, e.amount]).slice(-3)).toEqual([
      ['payment', '-50.00'],
      ['payment', '-30.00'],
      ['payment_void', '50.00'],
    ]);
    const twice = await as(app, finance, 'post', `/customer-payments/${res.body.id}/void`).send({ reason: 'Again' });
    expect([twice.status, twice.body.error?.code]).toEqual([409, 'CUSTOMER_PAYMENT_STATUS']);
  });

  it('voided after their shift closed leave its count as it was; in a closed day they are not voided', async () => {
    await creditSale(4);
    const shiftId = await openShift(almaz, 'Till 2', '0');
    const taken = await pay(almaz, { amount: '100' });
    const closed = await as(app, almaz, 'post', `/shifts/${shiftId}/close`).send({ denominations: { '100': 1 } });
    expect(closed.body).toMatchObject({ status: 'closed', expectedCash: '100.00', variance: '0.00' });
    const voided = await as(app, finance, 'post', `/customer-payments/${taken.body.id}/void`).send({
      reason: 'Bounced',
    });
    expect(voided.status).toBe(200);
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '100.00', expectedCash: '100.00' });
    expect((await auditOf('customer_payment.voided'))[0]?.data).toMatchObject({ cashTakenOut: false });

    const old = await pay(finance, { amount: '20', paymentDate: addDays(today(), -2) });
    expect(old.status, JSON.stringify(old.body)).toBe(201);
    await closeDay(addDays(today(), -1));
    const late = await as(app, finance, 'post', `/customer-payments/${old.body.id}/void`).send({ reason: 'Late' });
    expect([late.status, late.body.error?.code]).toEqual([409, 'DAY_CLOSED']);
    const inClosed = await pay(finance, { amount: '20', paymentDate: addDays(today(), -1) });
    expect([inClosed.status, inClosed.body.error?.details?.issues?.[0]?.path]).toEqual([400, ['body', 'paymentDate']]);
    const future = await pay(finance, { amount: '20', paymentDate: addDays(today(), 1) });
    expect(future.status).toBe(400);
  });

  it('come back on account when their sale is voided; a return refunds to credit only what is unpaid', async () => {
    const sale = await creditSale(2); // 90
    const paid = (await pay(finance, { amount: '60' })).body as CustomerPayment;
    const refund = await as(app, seller, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: sale.id,
      reason: 'Unopened',
      refund: { methodId: methods.CREDIT },
      lines: [{ lineNo: 1, quantity: 1 }],
    });
    expect(refund.status).toBe(403); // the seller does not take returns
    await addStaff(db, 'returner', { branchIds: [branchId], permissions: ['pos.return', 'shift.own'] });
    const returner = await signIn(app, 'returner');
    await openShift(returner, 'Till 3');
    const tooMuch = await as(app, returner, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: sale.id,
      reason: 'Unopened',
      refund: { methodId: methods.CREDIT },
      lines: [{ lineNo: 1, quantity: 1 }],
    });
    expect([tooMuch.status, tooMuch.body.error?.details?.issues?.[0]?.message]).toEqual([
      400,
      'At most 30.00 of this sale is owed on credit',
    ]);

    const voided = await as(app, seller, 'post', `/sales/${sale.id}/void`).send({ reason: 'Wrong customer' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(await openSales()).toMatchObject({ balance: '-60.00', onAccount: '60.00', sales: [] });
    expect(await creditOf()).toMatchObject({ balance: '-60.00', available: '1060.00' });
    const after = (await as(app, finance, 'get', `/customer-payments/${paid.id}`)).body;
    expect(after).toMatchObject({ unallocated: '60.00', allocations: [{ counts: false }] });

    // The money on account settles the next sale.
    const next = await creditSale(1); // 45
    const allocated = await as(app, finance, 'post', `/customer-payments/${paid.id}/allocations`).send({});
    expect(allocated.body).toMatchObject({ unallocated: '15.00' });
    expect(allocated.body.allocations.at(-1)).toMatchObject({ saleNumber: next.number, amount: '45.00' });
    expect(await creditOf()).toMatchObject({ balance: '-15.00' });
  });

  it('are listed with the posted total, read by report readers, and printed in the letterhead', async () => {
    await creditSale(4);
    const a = (await pay(finance, { amount: '20' })).body;
    const b = (await pay(finance, { amount: '30', paymentDate: addDays(today(), -1) })).body;
    await as(app, finance, 'post', `/customer-payments/${a.id}/void`).send({ reason: 'Error' });

    const list = await as(app, auditor, 'get', '/customer-payments');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 2, totalAmount: '30.00' });
    expect(list.body.payments.map((p: { number: string }) => p.number)).toEqual([a.number, b.number]);
    const posted = await as(app, finance, 'get', `/customer-payments?status=posted&customerId=${clinic.id}`);
    expect(posted.body.payments.map((p: { id: string }) => p.id)).toEqual([b.id]);
    const yesterday = await as(
      app,
      finance,
      'get',
      `/customer-payments?from=${addDays(today(), -1)}&to=${addDays(today(), -1)}`,
    );
    expect(yesterday.body.total).toBe(1);

    const receipt = await as(app, finance, 'get', `/customer-payments/${b.id}/receipt`);
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(200);
    expect(receipt.body).toMatchObject({
      payment: { id: b.id, amount: '30.00' },
      pharmacy: { nameEn: expect.any(String) },
      branch: { nameEn: expect.any(String) },
      width: expect.stringMatching(/^(58|80)$/),
      language: expect.stringMatching(/^(am|en)$/),
    });
  });
});

describe('receivables', () => {
  it('ages what each customer owes from the sale’s due date by their payment terms, less what is on account', async () => {
    const recent = await creditSale(2); // 90, due in 30 days
    const old = await creditSale(1); // 45, dated back below
    await withTransaction(owner.db, async (tx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(tx);
      await tx
        .updateTable('sale')
        .set({ business_date: addDays(today(), -75) })
        .where('id', '=', old.id)
        .execute();
    });
    const terms = await as(app, finance, 'patch', `/customers/${clinic.id}`).send({ paymentTermsDays: 15 });
    expect(terms.body).toMatchObject({ paymentTermsDays: 15 });
    await pay(finance, { amount: '10', allocations: [] });

    const other = await as(app, finance, 'post', '/customers').send({ name: 'Kality NGO', paymentTermsDays: 0 });
    expect(other.body).toMatchObject({ paymentTermsDays: 0 });

    const report = await as(app, auditor, 'get', '/receivables');
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body).toMatchObject({
      asOf: today(),
      customers: [
        {
          customer: { id: clinic.id, paymentTermsDays: 15, creditLimit: '1000.00' },
          // 75 days old, due after 15: 60 days past due.
          buckets: { current: '90.00', days1To30: '0.00', days31To60: '45.00', days61To90: '0.00', over90: '0.00' },
          onAccount: '10.00',
          balance: '125.00',
          oldestDueDate: addDays(today(), -60),
        },
      ],
      totals: { onAccount: '10.00', balance: '125.00', buckets: { current: '90.00', days31To60: '45.00' } },
    });
    expect(report.body.customers).toHaveLength(1); // a customer who owes nothing is left out
    // Cross-check (#140): the balance is the customer statement's closing balance today.
    const statement = await as(
      app,
      auditor,
      'get',
      `/customers/${clinic.id}/statement?from=${addDays(today(), -90)}&to=${today()}`,
    );
    expect(statement.status, JSON.stringify(statement.body)).toBe(200);
    expect(statement.body.closing).toBe('125.00');
    // Aged on an earlier date (#140), the old sale is younger and the recent one not yet due.
    const earlier = (await as(app, auditor, 'get', `/receivables?asOf=${addDays(today(), -40)}`)).body;
    expect(earlier.asOf).toBe(addDays(today(), -40));
    expect(earlier.totals.buckets).toMatchObject({ current: '90.00', days1To30: '45.00', days31To60: '0.00' });
    expect(recent.number).toBeTruthy();
    expect((await as(app, auditor, 'get', '/receivables?search=kality')).body.customers).toEqual([]);
    expect((await as(app, almaz, 'get', '/receivables')).status).toBe(403);
  });

  it('show in the day close: what customers paid by method, with references and the payments', async () => {
    await creditSale(4); // 180
    const shiftId = await openShift(almaz, 'Till 2', '0');
    const cash = (await pay(almaz, { amount: '40' })).body;
    const bank = (await pay(finance, { methodId: methods.BANK, amount: '60', reference: 'FT-55', payer: 'Clinic' }))
      .body;
    await as(app, finance, 'post', `/customer-payments/${bank.id}/void`).send({ reason: 'Bounced' });

    const report = (await as(app, manager, 'get', '/day-close')).body;
    const byCode = Object.fromEntries(
      report.methods.map((m: { method: { code: string } }) => [m.method.code, m]),
    ) as Record<string, { taken: string; received: string; net: string }>;
    expect(byCode.CASH).toMatchObject({ received: '40.00' });
    expect(byCode.BANK).toMatchObject({ taken: '0.00', refunded: '0.00', received: '0.00', net: '0.00' });
    expect(byCode.CREDIT).toMatchObject({ taken: '180.00', received: '0.00' });
    expect(
      report.references
        .filter((r: { kind: string }) => r.kind.startsWith('payment'))
        .map((r: { kind: string; number: string; amount: string; payer: string }) => [
          r.kind,
          r.number,
          r.amount,
          r.payer,
        ]),
    ).toEqual([
      ['payment', bank.number, '60.00', 'Clinic'],
      ['payment_void', bank.number, '-60.00', 'Clinic'],
    ]);
    expect(report.customerPayments).toMatchObject({
      received: { count: 2, total: '100.00' },
      voided: { count: 1, total: '60.00' },
      payments: [
        { number: cash.number, customer: { code: clinic.code }, amount: '40.00', status: 'posted' },
        { number: bank.number, reference: 'FT-55', status: 'voided' },
      ],
    });
    expect(await shiftOf(shiftId)).toMatchObject({ cashReceived: '40.00', expectedCash: '40.00' });
    expect(sellerShift).toBeTruthy();
  });
});
