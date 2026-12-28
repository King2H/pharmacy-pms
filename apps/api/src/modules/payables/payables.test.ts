import { randomUUID } from 'node:crypto';
import { addDays, businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellableId: string;
let buyer: Signed;
let finance: Signed;
let auditor: Signed;
let supplierId: string;
let otherSupplierId: string;
let boxId: string;
let mark: string;

const today = () => businessDate(new Date());
const year = () => today().slice(0, 4);

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  await addStaff(db, 'buyer', {
    branchIds: [branchId],
    permissions: ['purchasing.manage', 'catalog.manage'],
  });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  supplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import', paymentTermsDays: 30 }))
    .body.id;
  otherSupplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Addis Med Supply' })).body.id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const productId = (
    await as(app, buyer, 'post', '/products').send({ brandName: 'Amoxil 500', categoryId, productClass: 'rx' })
  ).body.id;
  await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Capsule', factor: 1 });
  boxId = (await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Box', factor: 100 })).body.id;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

let batch = 0;
/** Posts a goods receipt and returns the invoice it made payable, if any. */
async function receive(
  options: {
    invoiceNo?: string;
    invoiceDate?: string;
    tax?: string;
    paidQty?: number;
    bonusQty?: number;
    unitCost?: string;
    supplier?: string;
  } = {},
): Promise<{ receiptId: string; invoiceId: string | undefined }> {
  batch += 1;
  const created = await as(app, buyer, 'post', '/goods-receipts').send({
    supplierId: options.supplier ?? supplierId,
    supplierInvoiceNo: options.invoiceNo ?? `INV-${batch}`,
    invoiceDate: options.invoiceDate ?? today(),
    invoiceTaxAmount: options.tax ?? '0',
    lines: [
      {
        productUnitId: boxId,
        batchNo: `B${batch}`,
        expiry: addDays(today(), 730),
        paidQty: options.paidQty ?? 10,
        bonusQty: options.bonusQty ?? 0,
        unitCost: options.unitCost ?? '450',
        locationId: sellableId,
      },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const posted = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  const invoice = await db
    .selectFrom('supplier_invoice')
    .select('id')
    .where('goods_receipt_id', '=', created.body.id)
    .executeTakeFirst();
  return { receiptId: created.body.id, invoiceId: invoice?.id };
}

/** A payment by bank transfer, with a transaction id of its own unless the test gives one (#122). */
const pay = (body: Record<string, unknown>, who: Signed = finance) =>
  as(app, who, 'post', '/supplier-payments').send({
    idempotencyKey: randomUUID(),
    supplierId,
    method: 'bank_transfer',
    reference: `TX-${randomUUID().slice(0, 8)}`,
    ...body,
  });

const invoice = async (id: string) => (await as(app, finance, 'get', `/supplier-invoices/${id}`)).body;

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('supplier invoices', () => {
  it('records an invoice when a receipt is posted: its total plus VAT, due after the payment terms', async () => {
    const { receiptId, invoiceId } = await receive({ invoiceNo: 'EPI-77', tax: '675.00' });
    const receipt = (await as(app, buyer, 'get', `/goods-receipts/${receiptId}`)).body;
    expect(receipt).toMatchObject({ total: '4500.00', invoiceTaxAmount: '675.00', invoiceTotal: '5175.00' });

    expect(await invoice(invoiceId!)).toMatchObject({
      supplier: { id: supplierId, name: 'Ethio Pharma Import' },
      goodsReceipt: { id: receiptId, number: `B01-GRN-${year()}-000001` },
      invoiceNo: 'EPI-77',
      invoiceDate: today(),
      dueDate: addDays(today(), 30),
      subtotal: '4500.00',
      taxAmount: '675.00',
      amount: '5175.00',
      paid: '0.00',
      credited: '0.00',
      open: '5175.00',
      status: 'open',
      daysOverdue: 0,
      payments: [],
      creditNotes: [],
    });
    expect(await auditOf('supplier_invoice.recorded')).toEqual([
      {
        entity_id: invoiceId,
        data: {
          supplierId,
          invoiceNo: 'EPI-77',
          goodsReceipt: `B01-GRN-${year()}-000001`,
          amount: '5175.00',
          taxAmount: '675.00',
          dueDate: addDays(today(), 30),
        },
      },
    ]);
    // The invoice is a record of what was posted: not even the owner changes it.
    expect(
      await pgErrorCode(sql`UPDATE supplier_invoice SET amount = 1, subtotal = 1, tax_amount = 0`.execute(db)),
    ).toBe('23001');
  });

  it('records no invoice for a receipt of bonus stock only', async () => {
    const { invoiceId } = await receive({ paidQty: 0, bonusQty: 5 });
    expect(invoiceId).toBeUndefined();
  });

  it('lists unpaid invoices, the earliest due first, and settled ones apart', async () => {
    const late = await receive({ invoiceDate: addDays(today(), -40) });
    const fresh = await receive();
    const list = (await as(app, finance, 'get', '/supplier-invoices')).body;
    expect(list.total).toBe(2);
    expect(list.invoices.map((i: { id: string }) => i.id)).toEqual([late.invoiceId, fresh.invoiceId]);
    expect(list.invoices[0]).toMatchObject({ dueDate: addDays(today(), -10), daysOverdue: 10 });

    await pay({ allocations: [{ invoiceId: late.invoiceId, amount: '4500' }] });
    expect((await as(app, finance, 'get', '/supplier-invoices')).body.invoices).toHaveLength(1);
    const paid = (await as(app, finance, 'get', '/supplier-invoices?status=paid')).body;
    expect(paid.invoices).toEqual([expect.objectContaining({ id: late.invoiceId, status: 'paid', daysOverdue: 0 })]);
    expect(
      (await as(app, finance, 'get', `/supplier-invoices?status=all&supplierId=${otherSupplierId}`)).body.total,
    ).toBe(0);
  });
});

describe('supplier payments', () => {
  it('settles invoices in part and in full, never more than is open', async () => {
    const first = await receive();
    const second = await receive({ tax: '100' });

    const partial = await pay({
      reference: 'CBE-123',
      allocations: [{ invoiceId: first.invoiceId, amount: '1000.5' }],
    });
    expect(partial.status, JSON.stringify(partial.body)).toBe(201);
    expect(partial.body).toMatchObject({
      number: `B01-SPY-${year()}-000001`,
      status: 'posted',
      supplier: { id: supplierId },
      paymentDate: today(),
      method: 'bank_transfer',
      reference: 'CBE-123',
      amount: '1000.50',
      withholdingAmount: '0.00',
      withholdingRate: null,
      paidAmount: '1000.50',
      allocations: [
        expect.objectContaining({ invoiceId: first.invoiceId, amount: '1000.50', withholdingAmount: '0.00' }),
      ],
      createdBy: expect.any(String),
    });
    expect(await invoice(first.invoiceId!)).toMatchObject({
      paid: '1000.50',
      open: '3499.50',
      status: 'partially_paid',
    });

    const tooMuch = await pay({ allocations: [{ invoiceId: first.invoiceId, amount: '3499.51' }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error).toMatchObject({
      code: 'INVOICE_BALANCE_EXCEEDED',
      details: { invoiceId: first.invoiceId, open: '3499.50' },
    });

    const rest = await pay({
      method: 'cheque',
      allocations: [
        { invoiceId: first.invoiceId, amount: '3499.50' },
        { invoiceId: second.invoiceId, amount: '4600' },
      ],
    });
    expect(rest.status, JSON.stringify(rest.body)).toBe(201);
    expect(rest.body).toMatchObject({ number: `B01-SPY-${year()}-000002`, amount: '8099.50', paidAmount: '8099.50' });
    expect(await invoice(first.invoiceId!)).toMatchObject({ open: '0.00', status: 'paid' });
    expect((await invoice(second.invoiceId!)).payments).toEqual([
      expect.objectContaining({ id: rest.body.id, method: 'cheque', amount: '4600.00', status: 'posted' }),
    ]);
    expect((await as(app, finance, 'get', '/supplier-payments')).body).toMatchObject({
      total: 2,
      payments: [
        expect.objectContaining({ id: rest.body.id, invoices: 2 }),
        expect.objectContaining({ id: partial.body.id, invoices: 1 }),
      ],
    });
    expect((await auditOf('supplier_payment.posted')).map((event) => event.data)).toEqual([
      expect.objectContaining({ number: `B01-SPY-${year()}-000001`, amount: '1000.50', paidAmount: '1000.50' }),
      expect.objectContaining({ number: `B01-SPY-${year()}-000002`, amount: '8099.50' }),
    ]);
  });

  it('records a payment sent again with the same key once; the key with another request is refused (#186)', async () => {
    const { invoiceId } = await receive();
    const count = async () =>
      Number(
        (
          await db
            .selectFrom('supplier_payment')
            .select((p) => p.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const body = { idempotencyKey: randomUUID(), reference: 'CBE-186', allocations: [{ invoiceId, amount: '1000' }] };

    const first = await pay(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const open = (await invoice(invoiceId!)).open as string;
    // Sent again, it takes its reference once and needs no approval for it.
    const again = await pay(body);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, number: first.body.number });
    expect(await count()).toBe(1);
    expect((await invoice(invoiceId!)).open).toBe(open);

    // Two presses at once wait for each other: one payment.
    const pressed = {
      idempotencyKey: randomUUID(),
      method: 'cash',
      reference: null,
      allocations: [{ invoiceId, amount: '1' }],
    };
    const [a, b] = await Promise.all([pay(pressed), pay(pressed)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await count()).toBe(2);

    const reused = await pay({ ...body, allocations: [{ invoiceId, amount: '999' }] });
    expect([reused.status, reused.body.error?.code, reused.body.error?.details]).toEqual([
      409,
      'IDEMPOTENCY_KEY_REUSED',
      { number: first.body.number },
    ]);
    expect(await count()).toBe(2);
    expect((await pay({ ...body, idempotencyKey: undefined })).status).toBe(400);
  });

  it('refuses invoices of another supplier, repeated invoices, future dates and nothing to settle', async () => {
    const own = await receive();
    const other = await receive({ supplier: otherSupplierId });
    const otherSupplier = await pay({ allocations: [{ invoiceId: other.invoiceId, amount: '1' }] });
    expect(otherSupplier.status).toBe(400);
    expect(otherSupplier.body.error.details.issues[0]).toMatchObject({ path: ['body', 'allocations', 0, 'invoiceId'] });
    const unknown = await pay({ allocations: [{ invoiceId: '019a0000-0000-7000-8000-000000000000', amount: '1' }] });
    expect(unknown.status).toBe(400);
    const repeated = await pay({
      allocations: [
        { invoiceId: own.invoiceId, amount: '1' },
        { invoiceId: own.invoiceId, amount: '1' },
      ],
    });
    expect(repeated.status).toBe(400);
    const future = await pay({
      paymentDate: addDays(today(), 1),
      allocations: [{ invoiceId: own.invoiceId, amount: '1' }],
    });
    expect(future.status).toBe(400);
    expect(future.body.error.details.issues[0]).toMatchObject({ path: ['body', 'paymentDate'] });
    // A closed business day (#94) takes no payment dated into it.
    const closer = await db
      .selectFrom('app_user')
      .select('id')
      .where('username', '=', 'finance')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('day_close')
      .values({ branch_id: branchId, business_date: addDays(today(), -1), closed_by: closer.id })
      .execute();
    const closedDay = await pay({
      paymentDate: addDays(today(), -2),
      allocations: [{ invoiceId: own.invoiceId, amount: '1' }],
    });
    expect(closedDay.status).toBe(400);
    expect(closedDay.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'paymentDate'],
      message: expect.stringContaining('is closed'),
    });
    expect((await pay({ allocations: [] })).status).toBe(400);
    expect((await pay({ allocations: [{ invoiceId: own.invoiceId, amount: '0' }] })).status).toBe(400);
    expect(await db.selectFrom('supplier_payment').select('id').execute()).toEqual([]);
  });

  it('withholds on invoices that reach the threshold, only when switched on', async () => {
    const large = await receive({ paidQty: 50, unitCost: '450', tax: '3375' }); // 22,500 before VAT
    const small = await receive({ paidQty: 2, unitCost: '450' }); // 900
    const body = {
      withhold: true,
      allocations: [
        { invoiceId: large.invoiceId, amount: '25875' },
        { invoiceId: small.invoiceId, amount: '900' },
      ],
    };
    const off = await pay(body);
    expect(off.status).toBe(400);
    expect(off.body.error.details.issues[0]).toMatchObject({ path: ['body', 'withhold'] });

    await writeSetting(db, { key: 'payables.withholding_enabled', value: true, branchId: null, actor: SYSTEM_ACTOR });
    const paid = await pay(body);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(paid.body).toMatchObject({
      amount: '26775.00',
      withholdingAmount: '675.00', // 3% of 22,500, the VAT-free part of the large invoice
      withholdingRate: '3.00',
      paidAmount: '26100.00',
    });
    expect(paid.body.allocations).toEqual([
      expect.objectContaining({ invoiceId: large.invoiceId, amount: '25875.00', withholdingAmount: '675.00' }),
      expect.objectContaining({ invoiceId: small.invoiceId, amount: '900.00', withholdingAmount: '0.00' }),
    ]);
    // What is withheld settles the invoice too: the supplier is owed nothing more.
    expect(await invoice(large.invoiceId!)).toMatchObject({ open: '0.00', status: 'paid' });
    expect((await as(app, finance, 'get', '/payables')).body.withholding).toEqual({
      enabled: true,
      ratePercent: '3.00',
      threshold: '20000.00',
    });
  });

  it('voids a payment once, with a reason: the invoices are open again; nothing else changes', async () => {
    const { invoiceId } = await receive();
    const payment = (await pay({ allocations: [{ invoiceId, amount: '4500' }] })).body;
    const voided = await as(app, finance, 'post', `/supplier-payments/${payment.id}/void`).send({
      reason: 'Entered twice',
    });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toMatchObject({ status: 'voided', voidReason: 'Entered twice', voidedAt: expect.any(String) });
    expect(await invoice(invoiceId!)).toMatchObject({ paid: '0.00', open: '4500.00', status: 'open' });
    expect((await invoice(invoiceId!)).payments).toEqual([expect.objectContaining({ status: 'voided' })]);
    const again = await as(app, finance, 'post', `/supplier-payments/${payment.id}/void`).send({ reason: 'x' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'SUPPLIER_PAYMENT_STATUS', details: { status: 'voided' } });
    expect(await auditOf('supplier_payment.voided')).toEqual([
      {
        entity_id: payment.id,
        data: { number: payment.number, supplierId, amount: '4500.00', reason: 'Entered twice' },
      },
    ]);

    // Even the owner cannot change or remove a payment; the API's role cannot delete one.
    expect(
      await pgErrorCode(sql`UPDATE supplier_payment SET amount = 1 WHERE id = ${payment.id}`.execute(owner.db)),
    ).toBe('23001');
    expect(
      await pgErrorCode(
        sql`UPDATE supplier_payment SET status = 'posted', void_reason = NULL, voided_at = NULL WHERE id = ${payment.id}`.execute(
          owner.db,
        ),
      ),
    ).toBe('23001');
    expect(await pgErrorCode(sql`DELETE FROM supplier_payment WHERE id = ${payment.id}`.execute(db))).toBe('42501');
    expect(await pgErrorCode(sql`UPDATE supplier_payment_allocation SET amount = 1`.execute(db))).toBe('42501');
  });
});

describe('supplier payment references (#122)', () => {
  it('needs a reference for every method but cash, taken once per method, voided payments included', async () => {
    const { invoiceId } = await receive();
    const part = (amount: string) => [{ invoiceId, amount }];

    const missing = await pay({ method: 'cheque', reference: null, allocations: part('100') });
    expect([missing.status, missing.body.error?.details?.issues?.[0]?.path]).toEqual([400, ['body', 'reference']]);
    const cash = await pay({ method: 'cash', reference: null, allocations: part('100') });
    expect(cash.status, JSON.stringify(cash.body)).toBe(201);

    const first = await pay({ reference: 'FT 2412', allocations: part('100') });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const reused = await pay({ reference: 'ft2412', allocations: part('100') });
    expect([reused.status, reused.body.error?.code]).toEqual([409, 'PAYMENT_REFERENCE_USED']);
    expect(reused.body.error.details).toMatchObject({
      field: ['body', 'reference'],
      document: { type: 'supplier_payment', number: first.body.number },
    });
    // A cheque numbered the same is another payment method's reference.
    expect((await pay({ method: 'cheque', reference: 'FT2412', allocations: part('100') })).status).toBe(201);

    expect(
      (await as(app, finance, 'post', `/supplier-payments/${first.body.id}/void`).send({ reason: 'Entered twice' }))
        .status,
    ).toBe(200);
    expect((await pay({ reference: 'FT2412', allocations: part('100') })).body.error?.code).toBe(
      'PAYMENT_REFERENCE_USED',
    );

    // The owner may approve taking it again; the approval is recorded with the payment.
    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'], pin: true });
    const approved = await pay({
      reference: 'FT2412',
      allocations: part('100'),
      referenceApproval: { username: 'boss', pin: STAFF_PIN, reason: 'Bank split the transfer' },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    const row = await db
      .selectFrom('payment_reference')
      .innerJoin('approval', 'approval.id', 'payment_reference.approval_id')
      .select(['payment_reference.override', 'approval.subject_id', 'approval.permission_code'])
      .where('payment_reference.document_id', '=', approved.body.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      override: 'approved',
      subject_id: approved.body.id,
      permission_code: 'payments.reuse_reference',
    });
  });
});

describe('supplier credit notes', () => {
  it('is recorded once when sent again with the same key; the key with another request is refused (#186)', async () => {
    const { invoiceId } = await receive({ tax: '675' });
    const count = async () =>
      Number(
        (
          await db
            .selectFrom('supplier_credit_note')
            .select((c) => c.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const credit = (body: Record<string, unknown>) => as(app, finance, 'post', '/supplier-credit-notes').send(body);
    const body = { idempotencyKey: randomUUID(), invoiceId, amount: '100', reason: 'Damaged box' };

    const first = await credit(body);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await credit(body);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, number: first.body.number });
    expect(await count()).toBe(1);
    expect(await invoice(invoiceId!)).toMatchObject({ credited: '100.00' });

    const pressed = { ...body, idempotencyKey: randomUUID() };
    const [a, b] = await Promise.all([credit(pressed), credit(pressed)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(await invoice(invoiceId!)).toMatchObject({ credited: '200.00' });

    const reused = await credit({ ...body, amount: '50' });
    expect([reused.status, reused.body.error?.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    expect(await count()).toBe(2);
    expect((await credit({ ...body, idempotencyKey: undefined })).status).toBe(400);
  });

  it('lowers an invoice by no more than is open, and is voided once', async () => {
    const { invoiceId } = await receive({ tax: '675' });
    const note = await as(app, finance, 'post', '/supplier-credit-notes').send({
      idempotencyKey: randomUUID(),
      invoiceId,
      supplierReference: ' CN-9 ',
      amount: '575',
      taxAmount: '75',
      reason: 'Two boxes damaged',
    });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(note.body).toMatchObject({
      number: `B01-SCN-${year()}-000001`,
      status: 'posted',
      supplier: { id: supplierId },
      invoice: { id: invoiceId, invoiceNo: expect.any(String) },
      supplierReference: 'CN-9',
      noteDate: today(),
      amount: '575.00',
      taxAmount: '75.00',
      reason: 'Two boxes damaged',
    });
    expect(await invoice(invoiceId!)).toMatchObject({ credited: '575.00', open: '4600.00', status: 'partially_paid' });
    expect((await invoice(invoiceId!)).creditNotes).toEqual([expect.objectContaining({ id: note.body.id })]);

    const tooMuch = await as(app, finance, 'post', '/supplier-credit-notes').send({
      idempotencyKey: randomUUID(),
      invoiceId,
      amount: '4600.01',
      reason: 'x',
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error).toMatchObject({ code: 'INVOICE_BALANCE_EXCEEDED', details: { open: '4600.00' } });
    const taxAbove = await as(app, finance, 'post', '/supplier-credit-notes').send({
      idempotencyKey: randomUUID(),
      invoiceId,
      amount: '10',
      taxAmount: '11',
      reason: 'x',
    });
    expect(taxAbove.status).toBe(400);

    // A payment cannot settle what a credit note already took off.
    expect((await pay({ allocations: [{ invoiceId, amount: '4600.01' }] })).status).toBe(409);

    const voided = await as(app, finance, 'post', `/supplier-credit-notes/${note.body.id}/void`).send({
      reason: 'Supplier withdrew it',
    });
    expect(voided.body).toMatchObject({ status: 'voided', voidReason: 'Supplier withdrew it' });
    expect(await invoice(invoiceId!)).toMatchObject({ credited: '0.00', open: '5175.00', status: 'open' });
    const again = await as(app, finance, 'post', `/supplier-credit-notes/${note.body.id}/void`).send({ reason: 'x' });
    expect(again.body.error).toMatchObject({ code: 'SUPPLIER_CREDIT_NOTE_STATUS' });
    expect((await as(app, finance, 'get', `/supplier-credit-notes?supplierId=${supplierId}`)).body.total).toBe(1);
    expect((await auditOf('supplier_credit_note.posted')).length).toBe(1);
    expect((await auditOf('supplier_credit_note.voided')).length).toBe(1);
  });
});

describe('payables', () => {
  it('ages what is owed to each supplier by days past due', async () => {
    await receive({ invoiceDate: addDays(today(), -10) }); // due in 20 days: current
    await receive({ invoiceDate: addDays(today(), -75) }); // 45 days past due
    await receive({ invoiceDate: addDays(today(), -150), paidQty: 1 }); // 120 days past due
    const partly = await receive({ supplier: otherSupplierId, invoiceDate: addDays(today(), -5) }); // 5 days past due
    await pay({ supplierId: otherSupplierId, allocations: [{ invoiceId: partly.invoiceId, amount: '500' }] });

    const payables = await as(app, finance, 'get', '/payables');
    expect(payables.status).toBe(200);
    expect(payables.body).toMatchObject({
      asOf: today(),
      suppliers: [
        {
          supplier: { id: otherSupplierId, name: 'Addis Med Supply' },
          invoices: 1,
          current: '0.00',
          days1To30: '4000.00',
          days31To60: '0.00',
          days61To90: '0.00',
          over90: '0.00',
          total: '4000.00',
        },
        {
          supplier: { id: supplierId, name: 'Ethio Pharma Import' },
          invoices: 3,
          current: '4500.00',
          days1To30: '0.00',
          days31To60: '4500.00',
          days61To90: '0.00',
          over90: '450.00',
          total: '9450.00',
        },
      ],
      totals: {
        current: '4500.00',
        days1To30: '4000.00',
        days31To60: '4500.00',
        days61To90: '0.00',
        over90: '450.00',
        total: '13450.00',
      },
      withholding: { enabled: false },
    });
    // Ageing on an earlier date moves invoices into younger buckets.
    const earlier = (await as(app, finance, 'get', `/payables?asOf=${addDays(today(), -40)}`)).body;
    expect(earlier.totals).toMatchObject({ current: '8500.00', days1To30: '4500.00', days61To90: '450.00' });
    // Cross-check (#140): each supplier's total is what the documents leave owed: invoices less what posted
    // payments settled and posted credit notes took off.
    const { rows } = await sql<{ supplierId: string; owed: string }>`
      SELECT i.supplier_id AS "supplierId",
             (sum(i.amount)
              - coalesce(sum((SELECT sum(a.amount) FROM supplier_payment_allocation a
                               JOIN supplier_payment p ON p.id = a.supplier_payment_id
                              WHERE a.supplier_invoice_id = i.id AND p.status = 'posted')), 0)
              - coalesce(sum((SELECT sum(n.amount) FROM supplier_credit_note n
                              WHERE n.supplier_invoice_id = i.id AND n.status = 'posted')), 0))::numeric(14, 2)::text AS owed
        FROM supplier_invoice i
       WHERE i.branch_id = ${branchId}
       GROUP BY i.supplier_id`.execute(db);
    const owed = new Map(rows.map((row) => [row.supplierId, row.owed]));
    for (const row of payables.body.suppliers as { supplier: { id: string }; total: string }[]) {
      expect(row.total).toBe(owed.get(row.supplier.id));
    }
  });

  it('is for finance and auditors, of the signed-in branch only', async () => {
    const { invoiceId } = await receive();
    expect((await as(app, buyer, 'get', '/payables')).status).toBe(403);
    expect((await as(app, auditor, 'get', '/payables')).status).toBe(200);
    expect((await as(app, auditor, 'get', `/supplier-invoices/${invoiceId}`)).status).toBe(200);
    expect((await pay({ allocations: [{ invoiceId, amount: '1' }] }, auditor)).status).toBe(403);

    const otherBranch = await owner.db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Second', name_am: 'ሁለተኛ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Invoices never change, so the test moves this one past its trigger.
    await owner.db.transaction().execute(async (tx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(tx);
      await sql`UPDATE supplier_invoice SET branch_id = ${otherBranch.id}`.execute(tx);
    });
    expect((await as(app, finance, 'get', `/supplier-invoices/${invoiceId}`)).status).toBe(404);
    expect((await as(app, finance, 'get', '/payables')).body.suppliers).toEqual([]);
    expect((await pay({ allocations: [{ invoiceId, amount: '1' }] })).status).toBe(400);
  });
});
