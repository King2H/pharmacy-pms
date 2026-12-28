import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type QuarantineLot, type SupplierReturn } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { postMovements, receiveStock, reconcileLedger } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellableId: string;
let quarantineId: string;
let buyer: Signed;
let clerk: Signed;
let finance: Signed;
let auditor: Signed;
let cashier: Signed;
let supplierId: string;
let otherSupplierId: string;
let productId: string;
let boxId: string;
let mark: string;

const today = () => businessDate(new Date());
const number = (type: string, n: number) =>
  `${setupRequest().branch.code}-${type}-${today().slice(0, 4)}-${String(n).padStart(6, '0')}`;

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  quarantineId = setup.locations.find((l) => l.kind === 'quarantine')!.id;
  app = createApp({ db });
  await addStaff(db, 'buyer', {
    branchIds: [branchId],
    permissions: ['purchasing.manage', 'catalog.manage', 'costs.view', 'reports.stock'],
  });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'clerk', { branchIds: [branchId], permissions: ['purchasing.manage'] });
  clerk = await signIn(app, 'clerk');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  supplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import', paymentTermsDays: 30 }))
    .body.id;
  otherSupplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Addis Med Supply' })).body.id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, buyer, 'post', '/products').send({ brandName: 'Amoxil 500', categoryId, productClass: 'rx' })
  ).body.id;
  await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Capsule', factor: 1 });
  boxId = (await as(app, buyer, 'post', `/products/${productId}/units`).send({ nameEn: 'Box', factor: 100 })).body.id;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

let batch = 0;
/**
 * Posts a goods receipt of 10 boxes (1000 capsules) at 450 a box, with `tax` VAT on the invoice, and moves `held`
 * capsules of the lot to Quarantine. Returns the lot and the receipt's invoice.
 */
async function receive(options: { tax?: string; supplier?: string; held?: number } = {}) {
  batch += 1;
  const created = await as(app, buyer, 'post', '/goods-receipts').send({
    supplierId: options.supplier ?? supplierId,
    supplierInvoiceNo: `INV-${batch}`,
    invoiceDate: today(),
    invoiceTaxAmount: options.tax ?? '675',
    lines: [
      {
        productUnitId: boxId,
        batchNo: `B${batch}`,
        expiry: addDays(today(), 730),
        paidQty: 10,
        bonusQty: 0,
        unitCost: '450',
        locationId: sellableId,
      },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const posted = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  const line = await db
    .selectFrom('goods_receipt_line')
    .select('lot_id')
    .where('goods_receipt_id', '=', created.body.id)
    .executeTakeFirstOrThrow();
  const invoice = await db
    .selectFrom('supplier_invoice')
    .select('id')
    .where('goods_receipt_id', '=', created.body.id)
    .executeTakeFirstOrThrow();
  const lotId = line.lot_id as string;
  await hold(lotId, options.held ?? 300);
  return { lotId, receiptId: created.body.id as string, number: created.body.number as string, invoiceId: invoice.id };
}

/** Moves capsules of a lot from the counter to Quarantine. */
async function hold(lotId: string, quantity: number) {
  await withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        { lotId, locationId: sellableId, qtyDelta: -quantity, movementType: 'transfer_out' as const },
        { lotId, locationId: quarantineId, qtyDelta: quantity, movementType: 'transfer_in' as const },
      ].map((m) => ({
        ...m,
        branchId,
        unitCost: '4.5000',
        docType: 'TRF',
        docId: '00000000-0000-7000-8000-000000000009',
        docLineId: null,
        businessDate: today(),
      })),
      null,
    ),
  );
}

const open = async (invoiceId: string) => (await as(app, finance, 'get', `/supplier-invoices/${invoiceId}`)).body.open;

const send = (who: Signed, body: Record<string, unknown>) =>
  as(app, who, 'post', '/supplier-returns').send({ supplierId, reason: 'expired', ...body });

describe('returns to the supplier', () => {
  it('returns stock in Quarantine, numbered, and credits the invoice it was bought on with its VAT share', async () => {
    const { lotId, invoiceId, number: receiptNo } = await receive();
    expect(await open(invoiceId)).toBe('5175.00');

    const posted = await send(buyer, {
      supplierReference: 'RMA-77',
      note: 'Short-dated, agreed with the rep',
      lines: [{ lotId, locationId: quarantineId, quantity: 200 }],
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const ret = posted.body as SupplierReturn;
    expect(ret).toMatchObject({
      number: number('SUR', 1),
      supplier: { id: supplierId, name: 'Ethio Pharma Import' },
      reason: 'expired',
      supplierReference: 'RMA-77',
      requestCredit: true,
      quantity: 200,
      value: '900.0000',
      creditDue: '1035.00',
      credited: '1035.00',
      creditNotes: [{ number: number('SCN', 1), invoiceNo: 'INV-1', amount: '1035.00', taxAmount: '135.00' }],
      lines: [{ quantity: 200, unitCost: '4.5000', value: '900.0000', goodsReceipt: { number: receiptNo } }],
    });
    expect(await open(invoiceId)).toBe('4140.00');
    const balance = await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', quarantineId)
      .executeTakeFirstOrThrow();
    expect(balance.qty_on_hand).toBe(100);
    const movement = await db
      .selectFrom('stock_movement')
      .select(['movement_type', 'qty_delta', 'doc_type'])
      .where('doc_id', '=', ret.id)
      .executeTakeFirstOrThrow();
    expect(movement).toEqual({ movement_type: 'supplier_return', qty_delta: -200, doc_type: 'SUR' });
    expect(await reconcileLedger(db)).toEqual([]);

    const note = await db
      .selectFrom('supplier_credit_note')
      .select(['supplier_return_id', 'reason', 'supplier_reference'])
      .executeTakeFirstOrThrow();
    expect(note).toEqual({
      supplier_return_id: ret.id,
      reason: `Return to supplier ${ret.number}`,
      supplier_reference: 'RMA-77',
    });
    const actions = await db
      .selectFrom('audit_event')
      .select(['action', 'data'])
      .where('seq', '>', mark)
      .where('action', 'in', ['supplier_return.posted', 'supplier_credit_note.posted'])
      .orderBy('seq')
      .execute();
    expect(actions.map((a) => a.action)).toEqual(['supplier_credit_note.posted', 'supplier_return.posted']);
    expect(actions[1]!.data).toMatchObject({ number: ret.number, creditDue: '1035.00', credited: '1035.00' });

    const batchId = ret.lines[0]!.lot.batchId;
    const trace = (await as(app, buyer, 'get', `/batches/${batchId}`)).body;
    expect(
      trace.movements.map((m: { document: { number: string | null; party: string | null } }) => m.document),
    ).toContainEqual(expect.objectContaining({ type: 'SUR', number: ret.number, party: 'Ethio Pharma Import' }));

    // Voiding the credit note leaves the return as it was; what was credited goes down.
    const voided = await as(app, finance, 'post', `/supplier-credit-notes/${ret.creditNotes[0]!.id}/void`).send({
      reason: 'Supplier refused the credit',
    });
    expect(voided.status).toBe(200);
    const after = (await as(app, buyer, 'get', `/supplier-returns/${ret.id}`)).body as SupplierReturn;
    expect([after.creditDue, after.credited, after.creditNotes[0]!.status]).toEqual(['1035.00', '0.00', 'voided']);
  });

  it('credits no more than is open; without credit asked, raises none; opening stock is owed at cost', async () => {
    const paid = await receive();
    const pay = await as(app, finance, 'post', '/supplier-payments').send({
      idempotencyKey: randomUUID(),
      supplierId,
      method: 'bank_transfer',
      reference: 'FT-RETURN-1',
      allocations: [{ invoiceId: paid.invoiceId, amount: '4500.00' }],
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    const opening = (
      await withTransaction(db, (tx) =>
        receiveStock(tx, {
          branchId,
          businessDate: today(),
          docType: 'OPN',
          docId: '00000000-0000-7000-8000-000000000001',
          source: 'opening',
          movementType: 'opening',
          userId: null,
          lines: [
            {
              productId,
              batchNo: 'OLD1',
              expiry: { date: addDays(today(), -10), precision: 'day' },
              mfgDate: null,
              locationId: quarantineId,
              baseQuantity: 20,
              unitCost: '3.2500',
            },
          ],
        }),
      )
    )[0] as string;

    const partly = await send(buyer, {
      lines: [
        { lotId: paid.lotId, locationId: quarantineId, quantity: 200 },
        { lotId: opening, locationId: quarantineId, quantity: 20 },
      ],
    });
    expect(partly.status, JSON.stringify(partly.body)).toBe(201);
    expect(partly.body).toMatchObject({
      value: '965.0000',
      creditDue: '1100.00',
      credited: '675.00',
      creditNotes: [{ amount: '675.00', taxAmount: '88.04' }],
      lines: [{ goodsReceipt: { id: paid.receiptId } }, { goodsReceipt: null }],
    });
    expect(await open(paid.invoiceId)).toBe('0.00');

    const unpaid = await receive();
    const noCredit = await send(buyer, {
      requestCredit: false,
      lines: [{ lotId: unpaid.lotId, locationId: quarantineId, quantity: 100 }],
    });
    expect(noCredit.body).toMatchObject({
      requestCredit: false,
      creditDue: '517.50',
      credited: '0.00',
      creditNotes: [],
    });
    expect(await open(unpaid.invoiceId)).toBe('5175.00');
  });

  it('sends back only what came from this supplier, from Quarantine, and what is there', async () => {
    const own = await receive();
    const theirs = await receive({ supplier: otherSupplierId });

    const returnable = await as(app, clerk, 'get', `/supplier-returns/returnable?supplierId=${supplierId}`);
    expect(returnable.status).toBe(200);
    const lots = returnable.body.lots as QuarantineLot[];
    expect(lots.map((lot) => [lot.lotId, lot.quantity, lot.unitCost, lot.receivedFrom.type])).toEqual([
      [own.lotId, 300, null, 'GRN'],
    ]);

    const wrongSupplier = await send(buyer, {
      lines: [{ lotId: theirs.lotId, locationId: quarantineId, quantity: 1 }],
    });
    expect(wrongSupplier.status).toBe(400);
    expect(wrongSupplier.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'lines', 0, 'lotId'],
      message: `Received from Addis Med Supply (${theirs.number}): it goes back to them`,
    });
    const notHeld = await send(buyer, { lines: [{ lotId: own.lotId, locationId: sellableId, quantity: 1 }] });
    expect(notHeld.body.error.details.issues[0].path).toEqual(['body', 'lines', 0, 'locationId']);
    const tooMuch = await send(buyer, { lines: [{ lotId: own.lotId, locationId: quarantineId, quantity: 301 }] });
    expect(tooMuch.body.error.details.issues[0].path).toEqual(['body', 'lines', 0, 'quantity']);
    const noSupplier = await send(buyer, {
      supplierId: '00000000-0000-7000-8000-00000000abcd',
      lines: [{ lotId: own.lotId, locationId: quarantineId, quantity: 1 }],
    });
    expect(noSupplier.body.error.details.issues[0].path).toEqual(['body', 'supplierId']);
    expect(await db.selectFrom('supplier_credit_note').select('id').execute()).toEqual([]);

    const line = { lotId: own.lotId, locationId: quarantineId, quantity: 10 };
    expect((await send(finance, { lines: [line] })).status).toBe(403);
    expect((await send(cashier, { lines: [line] })).status).toBe(403);
    const byClerk = await send(clerk, { lines: [line] });
    expect(byClerk.status).toBe(201);
    expect(byClerk.body).toMatchObject({ value: null, creditDue: null, credited: null, creditNotes: [] });

    const list = await as(app, finance, 'get', '/supplier-returns');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({
      total: 1,
      returns: [{ id: byClerk.body.id, lines: 1, quantity: 10, value: null }],
    });
    const audited = await as(app, auditor, 'get', `/supplier-returns?supplierId=${otherSupplierId}`);
    expect(audited.body).toEqual({ returns: [], total: 0 });
    expect((await as(app, auditor, 'get', `/supplier-returns/${byClerk.body.id}`)).body.credited).toBe('51.75');
    expect((await as(app, cashier, 'get', '/supplier-returns')).status).toBe(403);
    expect((await as(app, finance, 'get', `/supplier-returns/returnable?supplierId=${supplierId}`)).status).toBe(403);
  });
});
