import { randomUUID } from 'node:crypto';
import { addDays, businessDate, type BatchCorrection, type BatchSales, type SaleTrace } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { postMovements, receiveStock, reconcileLedger } from './ledger.service.js';

/**
 * Batch corrections (#167, CA-19): a lot number or expiry mistyped on a posted goods receipt is put right by moving
 * what is left of the lot into a new lot of the corrected batch, at the same cost and from the same receipt. FEFO,
 * the expiry report, returns to the supplier, the trace and the controlled register then follow the corrected batch,
 * and what was sold under the mistyped one stays linked to it.
 */

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellableId: string;
let quarantineId: string;
let manager: Signed;
let pharmacist: Signed;
let technician: Signed;
let supplierId: string;
let cash: string;
let receipts = 0;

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
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['owner'] });
  manager = await signIn(app, 'manager');
  // The default roles: a pharmacist corrects batches, a technician does not.
  await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'], qualification: 'pharmacist' });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'technician', { branchIds: [branchId], roles: ['technician'], qualification: 'druggist' });
  technician = await signIn(app, 'technician');
  supplierId = (await as(app, manager, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id;
  cash = (await db.selectFrom('payment_method').select('id').where('code', '=', 'CASH').executeTakeFirstOrThrow()).id;
  const drawer = (await as(app, manager, 'post', '/cash-drawers').send({ name: 'Till 1' })).body.id as string;
  const shift = await as(app, pharmacist, 'post', '/shifts').send({ drawerId: drawer, openingFloat: '100' });
  expect(shift.status, JSON.stringify(shift.body)).toBe(201);
});

/** A product sold by the tablet, in boxes of 100, at 5 a tablet. */
async function product(productClass: 'otc' | 'controlled' = 'otc') {
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const created = await as(app, manager, 'post', '/products').send({
    brandName: productClass === 'otc' ? 'Paracetamol 500' : 'Pethidine 50',
    categoryId,
    productClass,
    ...(productClass === 'controlled' ? { controlledSchedule: 'narcotic' } : {}),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as string;
  const tablet = (await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Tablet', factor: 1 })).body
    .id as string;
  await as(app, manager, 'post', `/products/${id}/units/${tablet}/prices`).send({ price: '5' });
  const box = (await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn: 'Box', factor: 100 })).body
    .id as string;
  return { id, tablet, box };
}

/** Posts a goods receipt of `boxes` boxes at 450 a box (4.5 a tablet); returns the receipt and its lot. */
async function receive(item: { box: string }, batchNo: string, expiryDays: number, boxes = 10) {
  receipts += 1;
  const created = await as(app, manager, 'post', '/goods-receipts').send({
    supplierId,
    supplierInvoiceNo: `INV-${receipts}`,
    invoiceDate: today(),
    lines: [
      {
        productUnitId: item.box,
        batchNo,
        expiry: addDays(today(), expiryDays),
        paidQty: boxes,
        bonusQty: 0,
        unitCost: '450',
        locationId: sellableId,
      },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const posted = await as(app, manager, 'post', `/goods-receipts/${created.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  const line = await db
    .selectFrom('goods_receipt_line')
    .select('lot_id')
    .where('goods_receipt_id', '=', created.body.id)
    .executeTakeFirstOrThrow();
  return { id: created.body.id as string, number: created.body.number as string, lotId: line.lot_id as string };
}

/** Moves tablets of a lot from the counter to Quarantine. */
const hold = (lotId: string, quantity: number) =>
  withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        { locationId: sellableId, qtyDelta: -quantity, movementType: 'transfer_out' as const },
        { locationId: quarantineId, qtyDelta: quantity, movementType: 'transfer_in' as const },
      ].map((m) => ({
        ...m,
        lotId,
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

const sell = async (item: { tablet: string }, quantity: number) => {
  const res = await as(app, pharmacist, 'post', '/sales').send({
    idempotencyKey: randomUUID(),
    lines: [{ unitId: item.tablet, quantity }],
    payments: [{ methodId: cash, amount: `${quantity * 5}` }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; number: string };
};

/** The lots a sale took. */
const lotsOf = async (saleId: string) =>
  (
    await sql<{ lotId: string; quantity: number }>`
      SELECT sll.lot_id AS "lotId", sum(sll.base_quantity)::int AS quantity
      FROM sale_line_lot sll JOIN sale_line sl ON sl.id = sll.sale_line_id
      WHERE sl.sale_id = ${saleId} GROUP BY sll.lot_id`.execute(db)
  ).rows;

const onHand = async (lotId: string) =>
  (
    await db
      .selectFrom('stock_balance')
      .select(['location_id', 'qty_on_hand'])
      .where('lot_id', '=', lotId)
      .where('qty_on_hand', '<>', 0)
      .orderBy('location_id')
      .execute()
  ).map((row) => ({ locationId: row.location_id, quantity: row.qty_on_hand }));

/** Stock of the product at cost, from the balances. */
const worth = async (productId: string) =>
  (
    await sql<{ worth: string }>`
      SELECT coalesce(sum(sb.qty_on_hand * l.unit_cost), 0)::numeric(18, 4)::text AS worth
      FROM stock_balance sb JOIN lot l ON l.id = sb.lot_id JOIN batch b ON b.id = l.batch_id
      WHERE b.product_id = ${productId}`.execute(db)
  ).rows[0]!.worth;

const correct = (who: Signed, body: Record<string, unknown>) => as(app, who, 'post', '/batch-corrections').send(body);

describe('correcting a mistyped batch on a goods receipt', () => {
  it('moves what is left, at every location, into a lot of the corrected batch at the same cost and receipt', async () => {
    const item = await product();
    // The receipt was typed with expiry in two years; the packs say 200 days.
    const mistyped = await receive(item, 'PCM-01', 730);
    const before = await sell(item, 100);
    await hold(mistyped.lotId, 300);
    const value = await worth(item.id);

    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: ' pcm-01 ',
      expiry: addDays(today(), 200),
      reason: 'Expiry typed from the invoice, the packs say otherwise',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const correction = res.body as BatchCorrection;
    expect(correction).toMatchObject({
      number: number('BCR', 1),
      businessDate: today(),
      product: { id: item.id, brandName: 'Paracetamol 500' },
      from: { lotId: mistyped.lotId, batch: { batchNo: 'PCM-01', expiryDate: addDays(today(), 730) } },
      to: { batch: { batchNo: 'PCM-01', expiryDate: addDays(today(), 200), expiryPrecision: 'day' } },
      document: { type: 'GRN', id: mistyped.id, number: mistyped.number },
      baseQuantity: 900,
      reason: 'Expiry typed from the invoice, the packs say otherwise',
      createdBy: { name: 'pharmacist Bekele' },
    });
    const newLot = correction.to.lotId;
    expect(newLot).not.toBe(mistyped.lotId);

    // Nothing is left of the mistyped lot; the new one holds it where it was.
    expect(await onHand(mistyped.lotId)).toEqual([]);
    expect(await onHand(newLot)).toEqual(
      [
        { locationId: sellableId, quantity: 600 },
        { locationId: quarantineId, quantity: 300 },
      ].sort((a, b) => a.locationId.localeCompare(b.locationId)),
    );
    const [oldRow, newRow] = await Promise.all(
      [mistyped.lotId, newLot].map((id) =>
        db.selectFrom('lot').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
      ),
    );
    expect(newRow).toMatchObject({
      unit_cost: oldRow!.unit_cost,
      source: 'receipt',
      doc_type: 'GRN',
      doc_id: mistyped.id,
      origin_lot_id: mistyped.lotId,
      received_at: oldRow!.received_at,
    });
    // Worth is unchanged, and the ledger still adds up to the balances.
    expect(await worth(item.id)).toBe(value);
    expect(await reconcileLedger(db)).toEqual([]);
    const moves = await db
      .selectFrom('stock_movement')
      .select(['lot_id', 'qty_delta', 'unit_cost', 'doc_type'])
      .where('movement_type', '=', 'batch_correction')
      .execute();
    expect(moves).toHaveLength(4);
    expect(moves.every((m) => m.doc_type === 'BCR' && m.unit_cost === oldRow!.unit_cost)).toBe(true);
    expect(moves.reduce((total, m) => total + m.qty_delta, 0)).toBe(0);

    // The sale already made stays on the mistyped lot.
    expect(await lotsOf(before.id)).toEqual([{ lotId: mistyped.lotId, quantity: 100 }]);

    const audit = await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('action', '=', 'batch.corrected')
      .executeTakeFirstOrThrow();
    expect(audit.entity_id).toBe(correction.id);
    expect(audit.data).toMatchObject({
      number: correction.number,
      fromLotId: mistyped.lotId,
      toLotId: newLot,
      from: { batchNo: 'PCM-01', expiryDate: addDays(today(), 730) },
      to: { batchNo: 'PCM-01', expiryDate: addDays(today(), 200) },
      baseQuantity: 900,
    });
    await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
    const cashier = await signIn(app, 'cashier');
    expect((await as(app, cashier, 'get', `/batch-corrections/${correction.id}`)).status).toBe(403);
    const read = await as(app, pharmacist, 'get', `/batch-corrections/${correction.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(correction);
  });

  it('FEFO and the expiry report go by the corrected expiry', async () => {
    const item = await product();
    const mistyped = await receive(item, 'PCM-01', 730);
    await receive(item, 'PCM-02', 400);
    // Before the correction FEFO takes PCM-02, which seems to expire first.
    const first = await sell(item, 1);
    expect((await lotsOf(first.id))[0]!.lotId).not.toBe(mistyped.lotId);

    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PCM-01',
      expiry: addDays(today(), 60),
      reason: 'Expiry mistyped',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const corrected = res.body as BatchCorrection;
    const second = await sell(item, 1);
    expect(await lotsOf(second.id)).toEqual([{ lotId: corrected.to.lotId, quantity: 1 }]);

    const expiry = await as(app, manager, 'get', `/expiry?from=${today()}&to=${addDays(today(), 90)}`);
    expect(expiry.status, JSON.stringify(expiry.body)).toBe(200);
    const listed = JSON.stringify(expiry.body);
    expect(listed).toContain(corrected.to.batch.id);
    expect(listed).not.toContain(corrected.from.batch.id);
  });

  it('a corrected batch number is a new batch; the old number keeps its past', async () => {
    const item = await product();
    const mistyped = await receive(item, 'PCM-1O', 730);
    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PCM-10',
      expiry: addDays(today(), 730),
      reason: 'Letter O typed for a zero',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as BatchCorrection).to.batch).toMatchObject({ batchNo: 'PCM-10' });
    const batches = await db.selectFrom('batch').select('batch_no').where('product_id', '=', item.id).execute();
    expect(batches.map((b) => b.batch_no).sort()).toEqual(['PCM-10', 'PCM-1O']);
  });

  it('the corrected lot goes back to its supplier at its cost, crediting its receipt', async () => {
    const item = await product();
    const mistyped = await receive(item, 'PCM-01', 730);
    await hold(mistyped.lotId, 200);
    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PCM-01',
      expiry: addDays(today(), 100),
      reason: 'Expiry mistyped',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const lotId = (res.body as BatchCorrection).to.lotId;

    const returned = await as(app, manager, 'post', '/supplier-returns').send({
      supplierId,
      reason: 'expired',
      lines: [{ lotId, locationId: quarantineId, quantity: 200 }],
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);
    expect(returned.body).toMatchObject({
      value: '900.0000',
      lines: [{ quantity: 200, unitCost: '4.5000', goodsReceipt: { id: mistyped.id, number: mistyped.number } }],
      creditNotes: [{ invoiceNo: `INV-${receipts}`, amount: '900.00' }],
    });
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('the trace links the mistyped and the corrected batch both ways', async () => {
    const item = await product();
    const mistyped = await receive(item, 'PCM-01', 730);
    const before = await sell(item, 7);
    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PCM-01',
      expiry: addDays(today(), 200),
      reason: 'Expiry mistyped',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { from, to } = res.body as BatchCorrection;
    const after = await sell(item, 3);

    for (const [batch, linked] of [
      [to.batch, from.batch],
      [from.batch, to.batch],
    ] as const) {
      const trace = await as(app, pharmacist, 'get', `/batches/${batch.id}/sales`);
      expect(trace.status, JSON.stringify(trace.body)).toBe(200);
      const body = trace.body as BatchSales;
      expect(body.linkedBatches).toEqual([linked]);
      expect(body.sales.map((sale) => [sale.sale.number, sale.given])).toEqual([
        [after.number, 3],
        [before.number, 7],
      ]);
      expect(body.totals).toEqual({ given: 10, returned: 0, net: 10 });
    }

    // Backward, the sale after the correction came on the same receipt, from the same supplier.
    const back = await as(app, pharmacist, 'get', `/sales/${after.id}/trace`);
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    const lot = (back.body as SaleTrace).lines[0]!.lots[0]!;
    expect(lot).toMatchObject({
      lotId: to.lotId,
      batch: { id: to.batch.id },
      source: 'receipt',
      document: { type: 'GRN', id: mistyped.id, number: mistyped.number, party: 'Ethio Pharma Import' },
      receipts: [{ document: { number: mistyped.number }, supplier: { name: 'Ethio Pharma Import' } }],
    });
  });

  it('the controlled register shows the move, and counts nothing as received or issued for it', async () => {
    const item = await product('controlled');
    const mistyped = await receive(item, 'PTH-01', 730, 1);
    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PTH-07',
      expiry: addDays(today(), 730),
      reason: 'Batch number misread',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const register = await as(app, manager, 'get', `/controlled-register?from=${today()}&to=${today()}`);
    expect(register.status, JSON.stringify(register.body)).toBe(200);
    const [entry] = register.body.products as {
      received: number;
      issued: number;
      closing: number;
      entries: { kind: string; batch: { batchNo: string }; quantityIn: number; quantityOut: number; reason: string }[];
    }[];
    expect(entry).toMatchObject({ received: 100, issued: 0, closing: 100 });
    expect(
      entry!.entries
        .filter((e) => e.kind === 'batch_correction')
        .map((e) => [e.batch.batchNo, e.quantityIn, e.quantityOut, e.reason])
        .sort(),
    ).toEqual([
      ['PTH-01', 0, 100, 'Batch number misread'],
      ['PTH-07', 100, 0, 'Batch number misread'],
    ]);
  });

  it('shows in the exceptions report, by user, at the value moved', async () => {
    const item = await product();
    const mistyped = await receive(item, 'PCM-01', 730);
    const res = await correct(pharmacist, {
      lotId: mistyped.lotId,
      batchNo: 'PCM-01',
      expiry: addDays(today(), 200),
      reason: 'Expiry mistyped',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const report = await as(app, manager, 'get', `/reports/exceptions?from=${today()}&to=${today()}`);
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    const user = (report.body.users as { user: { username: string }; figures: Record<string, unknown> }[]).find(
      (u) => u.user.username === 'pharmacist',
    );
    expect(user?.figures.batchCorrection).toEqual({ count: 1, amount: '4500.00' });
    const docs = await as(
      app,
      manager,
      'get',
      `/reports/exceptions/documents?from=${today()}&to=${today()}&kind=batchCorrection&userId=${
        (await db.selectFrom('app_user').select('id').where('username', '=', 'pharmacist').executeTakeFirstOrThrow()).id
      }`,
    );
    expect(docs.status, JSON.stringify(docs.body)).toBe(200);
    expect(JSON.stringify(docs.body)).toContain(number('BCR', 1));
  });
});

describe('what a correction refuses', () => {
  it('refuses a lot that did not come on a receipt or opening stock', async () => {
    const item = await product();
    const found = '00000000-0000-7000-8000-0000000000f1';
    const [lotId] = await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'ADJ',
        docId: found,
        source: 'found',
        movementType: 'adjustment',
        userId: null,
        lines: [
          {
            productId: item.id,
            batchNo: 'PCM-09',
            expiry: { date: addDays(today(), 300), precision: 'day' },
            mfgDate: null,
            locationId: sellableId,
            baseQuantity: 10,
            unitCost: '4.5',
          },
        ],
      }),
    );
    const res = await correct(pharmacist, {
      lotId,
      batchNo: 'PCM-09',
      expiry: addDays(today(), 100),
      reason: 'Expiry mistyped',
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'BATCH_NOT_CORRECTABLE', details: { reason: 'source' } } });
  });

  it('refuses a recalled batch, an empty lot, the same batch, an unknown lot, and a user without batches.correct', async () => {
    const item = await product();
    const recalled = await receive(item, 'PCM-01', 730);
    const recall = await as(app, manager, 'post', '/recalls').send({
      productId: item.id,
      batchNos: ['PCM-01'],
      reason: 'Manufacturer recall',
      reference: 'EFDA-1',
    });
    expect(recall.status, JSON.stringify(recall.body)).toBe(201);
    const body = (lotId: string, batchNo = 'PCM-01') => ({
      lotId,
      batchNo,
      expiry: addDays(today(), 200),
      reason: 'Expiry mistyped',
    });
    const refused = await correct(pharmacist, body(recalled.lotId));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: { code: 'BATCH_NOT_CORRECTABLE', details: { reason: 'recalled' } } });

    const sold = await receive(item, 'PCM-02', 730, 1);
    await sell(item, 100);
    const empty = await correct(pharmacist, body(sold.lotId, 'PCM-02'));
    expect(empty.status).toBe(409);
    expect(empty.body).toMatchObject({ error: { code: 'BATCH_NOT_CORRECTABLE', details: { reason: 'empty' } } });

    const kept = await receive(item, 'PCM-03', 730);
    const same = await correct(pharmacist, { ...body(kept.lotId, 'PCM-03'), expiry: addDays(today(), 730) });
    expect(same.status).toBe(400);
    expect((await correct(pharmacist, body(randomUUID()))).status).toBe(404);
    expect((await correct(technician, body(kept.lotId, 'PCM-03'))).status).toBe(403);
    expect((await correct(pharmacist, { ...body(kept.lotId, 'PCM-03'), reason: ' ' })).status).toBe(400);
    expect(await db.selectFrom('batch_correction').select('id').execute()).toEqual([]);
  });
});
