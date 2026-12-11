import { addDays, businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { reconcileLedger } from '../inventory/index.js';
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
let buyerId: string;
let finance: Signed;
let cashier: Signed;
let supplierId: string;
let productId: string;
let units: { capsule: string; box: string };
let mark: string;

const today = () => businessDate(new Date());
const year = () => today().slice(0, 4);
const inTwoYears = () => addDays(today(), 730);

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  buyerId = await addStaff(db, 'buyer', {
    branchIds: [branchId],
    permissions: ['purchasing.manage', 'catalog.manage', 'prices.change'],
  });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  supplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, buyer, 'post', '/products').send({ brandName: 'Amoxil 500', categoryId, productClass: 'rx' })
  ).body.id;
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, buyer, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = { capsule: await add({ nameEn: 'Capsule', factor: 1 }), box: await add({ nameEn: 'Box', factor: 100 }) };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const line = (overrides: Record<string, unknown> = {}) => ({
  productUnitId: units.box,
  batchNo: ' am-2401 ',
  expiry: inTwoYears(),
  paidQty: 10,
  bonusQty: 2,
  unitCost: '450',
  locationId: sellableId,
  ...overrides,
});

const draft = (overrides: Record<string, unknown> = {}) =>
  as(app, buyer, 'post', '/goods-receipts').send({
    supplierId,
    supplierInvoiceNo: 'INV-1001',
    invoiceDate: today(),
    lines: [line()],
    ...overrides,
  });

const post = (id: string, confirmWarnings = false) =>
  as(app, buyer, 'post', `/goods-receipts/${id}/post`).send({ confirmWarnings });

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

const lots = () =>
  db
    .selectFrom('lot as l')
    .innerJoin('batch as b', 'b.id', 'l.batch_id')
    .innerJoin('stock_balance as s', 's.lot_id', 'l.id')
    .select([
      'l.id',
      'b.batch_no as batchNo',
      'l.unit_cost as unitCost',
      'l.doc_type as docType',
      's.qty_on_hand as qty',
    ])
    .orderBy('l.unit_cost', 'desc')
    .execute();

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe('goods receipts', () => {
  it('posts a receipt without an order: a lot whose cost the bonus dilutes, stock in, and never changes again', async () => {
    const created = await draft();
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      number: `B01-GRN-${year()}-000001`,
      status: 'draft',
      supplier: { id: supplierId, code: 'S00001', name: 'Ethio Pharma Import' },
      purchaseOrder: null,
      supplierInvoiceNo: 'INV-1001',
      total: '4500.00',
      issues: [],
      postedAt: null,
    });
    expect(created.body.lines).toEqual([
      expect.objectContaining({
        lineNo: 1,
        batchNo: 'AM-2401',
        expiryDate: inTwoYears(),
        expiryPrecision: 'day',
        paidQty: 10,
        bonusQty: 2,
        unitCost: '450.0000',
        lineTotal: '4500.00',
        baseUnitCost: '3.7500', // 4500 ÷ 1200 capsules
        location: expect.objectContaining({ id: sellableId }),
        lotId: null,
      }),
    ]);

    const posted = await post(id);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect(posted.body).toMatchObject({ status: 'posted', postedDate: today(), postedBy: expect.any(String) });
    expect(await lots()).toEqual([
      { id: posted.body.lines[0].lotId, batchNo: 'AM-2401', unitCost: '3.7500', docType: 'GRN', qty: 1200 },
    ]);
    expect(await reconcileLedger(owner.db)).toEqual([]);
    expect(await auditOf('goods_receipt.posted')).toEqual([
      {
        user_id: buyerId,
        entity_id: id,
        data: {
          number: created.body.number,
          supplierId,
          supplierInvoiceNo: 'INV-1001',
          purchaseOrder: null,
          lines: 1,
          baseUnits: 1200,
          invoiceTaxAmount: '0.00',
          total: '4500.00',
          warnings: [],
        },
      },
    ]);

    const again = await as(app, buyer, 'put', `/goods-receipts/${id}`).send({ supplierId, lines: [line()] });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'GOODS_RECEIPT_STATUS', details: { status: 'posted' } });
    expect((await post(id)).body.error.code).toBe('GOODS_RECEIPT_STATUS');
    const cancel = await as(app, buyer, 'post', `/goods-receipts/${id}/cancel`).send({ reason: 'Oops' });
    expect(cancel.status).toBe(409);
    expect(await pgErrorCode(sql`UPDATE goods_receipt SET notes = 'x' WHERE id = ${id}`.execute(owner.db))).toBe(
      '23001',
    );
    expect(
      await pgErrorCode(
        sql`UPDATE goods_receipt_line SET paid_qty = 1 WHERE goods_receipt_id = ${id}`.execute(owner.db),
      ),
    ).toBe('23001');
    expect(await pgErrorCode(sql`DELETE FROM goods_receipt`.execute(db))).toBe('42501');
  });

  it('keeps the bonus as a lot at no cost when the setting says bonus does not dilute', async () => {
    await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'purchasing.bonus_dilutes_cost',
      value: false,
      branchId: null,
    });
    const created = await draft({ lines: [line(), line({ batchNo: 'FREE-1', paidQty: 0, bonusQty: 1 })] });
    expect(created.body.lines.map((l: { baseUnitCost: string }) => l.baseUnitCost)).toEqual(['4.5000', '0.0000']);
    const posted = await post(created.body.id);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    const [paid, free] = posted.body.lines;
    expect(paid.bonusLotId).toEqual(expect.any(String));
    expect(free.bonusLotId).toBeNull();
    expect(await lots()).toEqual([
      { id: paid.lotId, batchNo: 'AM-2401', unitCost: '4.5000', docType: 'GRN', qty: 1000 },
      { id: paid.bonusLotId, batchNo: 'AM-2401', unitCost: '0.0000', docType: 'GRN', qty: 200 },
      { id: free.lotId, batchNo: 'FREE-1', unitCost: '0.0000', docType: 'GRN', qty: 100 },
    ]);
    expect(paid.baseUnitCost).toBe('4.5000');
  });

  it('refuses to post a receipt with errors, and writes nothing', async () => {
    const created = await draft({
      supplierInvoiceNo: '',
      invoiceDate: null,
      lines: [line({ expiry: addDays(today(), -1) }), line({ batchNo: 'B2', mfgDate: addDays(today(), 3) })],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.issues).toEqual([
      expect.objectContaining({
        lineNo: null,
        field: 'supplierInvoiceNo',
        severity: 'error',
        code: 'invoice_required',
      }),
      expect.objectContaining({ lineNo: null, field: 'invoiceDate', code: 'invoice_date_required' }),
      expect.objectContaining({ lineNo: 1, field: 'expiry', severity: 'error', code: 'expired' }),
      expect.objectContaining({ lineNo: 2, field: 'mfgDate', code: 'made_in_future' }),
    ]);
    const res = await post(created.body.id, true);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('GOODS_RECEIPT_NOT_VALID');
    expect(codes(res.body.error.details.issues)).toEqual(codes(created.body.issues));
    expect(await lots()).toEqual([]);
    expect((await as(app, buyer, 'get', `/goods-receipts/${created.body.id}`)).body.status).toBe('draft');
  });

  it('warns of short expiry, a changed cost and a selling price below cost, and posts once confirmed', async () => {
    expect((await post((await draft()).body.id)).status).toBe(200); // last cost 3.7500 a capsule
    const price = await as(app, buyer, 'post', `/products/${productId}/units/${units.capsule}/prices`).send({
      price: '5.00',
    });
    expect(price.status, JSON.stringify(price.body)).toBe(201);
    const created = await draft({
      supplierInvoiceNo: 'INV-1002',
      lines: [line({ expiry: addDays(today(), 90), unitCost: '660', bonusQty: 0 })], // 6.60 a capsule
    });
    expect(created.body.issues).toEqual([
      expect.objectContaining({ lineNo: 1, code: 'expires_soon', message: 'Expires in 90 days (within 180)' }),
      expect.objectContaining({
        lineNo: 1,
        severity: 'warning',
        code: 'cost_changed',
        message: '+76% against the last cost of 3.7500 per base unit',
      }),
      expect.objectContaining({ lineNo: 1, code: 'below_selling_price' }),
    ]);
    const unconfirmed = await post(created.body.id);
    expect(unconfirmed.status).toBe(409);
    expect(unconfirmed.body.error.code).toBe('GOODS_RECEIPT_WARNINGS');
    const posted = await post(created.body.id, true);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect(posted.body.issues).toEqual([]);
    const [audit] = await auditOf('goods_receipt.posted').then((rows) => rows.slice(-1));
    expect((audit!.data as { warnings: unknown }).warnings).toEqual([
      { lineNo: 1, code: 'expires_soon' },
      { lineNo: 1, code: 'cost_changed' },
      { lineNo: 1, code: 'below_selling_price' },
    ]);
  });

  it("receives a supplier's invoice once", async () => {
    expect((await post((await draft()).body.id)).status).toBe(200);
    const second = await draft({ supplierInvoiceNo: 'inv-1001', lines: [line({ batchNo: 'B2' })] });
    expect(codes(second.body.issues)).toEqual(['invoice_already_received']);
    expect((await post(second.body.id, true)).status).toBe(422);
  });

  it('receives against a sent order: paid units count, the order is partly received, then closed', async () => {
    const order = await as(app, buyer, 'post', '/purchase-orders').send({
      supplierId,
      lines: [{ productUnitId: units.box, quantity: 5 }],
    });
    const orderId = order.body.id as string;
    const orderLineId = order.body.lines[0].id as string;
    expect((await as(app, buyer, 'post', `/purchase-orders/${orderId}/send`)).status).toBe(200);

    const first = await draft({
      purchaseOrderId: orderId,
      lines: [
        line({ purchaseOrderLineId: orderLineId, paidQty: 3, bonusQty: 1 }),
        line({ productUnitId: units.capsule, batchNo: 'X1', paidQty: 10, bonusQty: 0, unitCost: '4' }),
      ],
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.purchaseOrder).toEqual({ id: orderId, number: order.body.number });
    expect(first.body.issues).toEqual([expect.objectContaining({ lineNo: 2, code: 'not_on_order' })]);
    expect((await post(first.body.id, true)).status).toBe(200);
    let po = (await as(app, buyer, 'get', `/purchase-orders/${orderId}`)).body;
    expect(po.status).toBe('partially_received');
    expect(po.lines[0].receivedBaseQty).toBe(300);
    expect((await as(app, buyer, 'post', `/purchase-orders/${orderId}/cancel`).send({ reason: 'x' })).status).toBe(409);

    const tooMany = await draft({
      purchaseOrderId: orderId,
      supplierInvoiceNo: 'INV-1002',
      lines: [line({ purchaseOrderLineId: orderLineId, paidQty: 3, bonusQty: 0, batchNo: 'B2' })],
    });
    expect(codes(tooMany.body.issues)).toEqual(['more_than_ordered']);
    const rest = await as(app, buyer, 'put', `/goods-receipts/${tooMany.body.id}`).send({
      supplierId,
      purchaseOrderId: orderId,
      supplierInvoiceNo: 'INV-1002',
      invoiceDate: today(),
      lines: [line({ purchaseOrderLineId: orderLineId, paidQty: 2, bonusQty: 0, batchNo: 'B2' })],
    });
    expect(rest.body.issues).toEqual([]);
    expect((await post(tooMany.body.id)).status).toBe(200);
    po = (await as(app, buyer, 'get', `/purchase-orders/${orderId}`)).body;
    expect(po).toMatchObject({ status: 'closed', closedAt: expect.any(String) });
    expect(po.lines[0].receivedBaseQty).toBe(500);
    expect((await auditOf('purchase_order.received')).map((row) => row.data)).toEqual([
      { number: order.body.number, from: 'sent', to: 'partially_received', goodsReceipt: first.body.number },
      { number: order.body.number, from: 'partially_received', to: 'closed', goodsReceipt: tooMany.body.number },
    ]);

    const closed = await draft({ purchaseOrderId: orderId, supplierInvoiceNo: 'INV-1003' });
    expect(closed.status).toBe(400);
    expect(closed.body.error.details.issues[0].path).toEqual(['body', 'purchaseOrderId']);
    const filtered = await as(app, finance, 'get', `/goods-receipts?purchaseOrderId=${orderId}`);
    expect(filtered.body.total).toBe(2);
    expect(filtered.body.receipts[0]).toMatchObject({ number: tooMany.body.number, total: '900.00', lines: 1 });
  });

  it("checks what a draft refers to: the supplier, the order's supplier and lines, units and locations", async () => {
    const other = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Other Supplier' })).body.id as string;
    const order = await as(app, buyer, 'post', '/purchase-orders').send({
      supplierId: other,
      lines: [{ productUnitId: units.box, quantity: 5 }],
    });
    await as(app, buyer, 'post', `/purchase-orders/${order.body.id}/send`);
    const path = async (body: Record<string, unknown>) =>
      ((await draft(body)).body.error?.details?.issues?.[0]?.path ?? []).join('.');
    expect(await path({ purchaseOrderId: order.body.id })).toBe('body.purchaseOrderId');
    expect(await path({ lines: [line({ purchaseOrderLineId: order.body.lines[0].id })] })).toBe(
      'body.lines.0.purchaseOrderLineId',
    );
    expect(await path({ lines: [line({ locationId: '00000000-0000-4000-8000-000000000000' })] })).toBe(
      'body.lines.0.locationId',
    );
    await as(app, buyer, 'patch', `/products/${productId}/units/${units.box}`).send({ isPurchasable: false });
    expect(await path({ lines: [line()] })).toBe('body.lines.0.productUnitId');
    expect(
      await path({ lines: [line({ productUnitId: units.capsule }), line({ productUnitId: units.capsule })] }),
    ).toBe('body.lines.1.batchNo');
    expect(await path({ lines: [line({ paidQty: 0, bonusQty: 0 })] })).toBe('body.lines.0.paidQty');
    expect(await path({ lines: [line({ expiry: '13/2027' })] })).toBe('body.lines.0.expiry');
  });

  it('cancels a draft with a reason; a cancelled draft is not posted', async () => {
    const created = await draft();
    const res = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/cancel`).send({
      reason: ' Wrong supplier ',
    });
    expect(res.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Wrong supplier',
      cancelledAt: expect.any(String),
    });
    expect((await post(created.body.id)).body.error.code).toBe('GOODS_RECEIPT_STATUS');
    expect((await auditOf('goods_receipt.cancelled'))[0]!.data).toEqual({
      number: created.body.number,
      reason: 'Wrong supplier',
    });
  });

  it('belongs to its branch; finance reads receipts, others do not see them', async () => {
    const created = await draft();
    expect((await as(app, finance, 'get', `/goods-receipts/${created.body.id}`)).status).toBe(200);
    expect((await as(app, finance, 'post', '/goods-receipts').send({ supplierId, lines: [] })).status).toBe(403);
    expect((await as(app, cashier, 'get', '/goods-receipts')).status).toBe(403);
    const locations = await as(app, cashier, 'get', '/locations');
    expect(locations.status).toBe(200);
    expect(locations.body).toContainEqual(
      expect.objectContaining({ id: sellableId, kind: 'sellable', isDefault: true, isActive: true }),
    );
    const otherBranch = await owner.db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Second', name_am: 'ሁለተኛ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`UPDATE goods_receipt SET branch_id = ${otherBranch.id} WHERE id = ${created.body.id}`.execute(owner.db);
    expect((await as(app, buyer, 'get', `/goods-receipts/${created.body.id}`)).status).toBe(404);
    expect((await as(app, buyer, 'get', '/goods-receipts')).body).toEqual({ receipts: [], total: 0 });
  });
});
