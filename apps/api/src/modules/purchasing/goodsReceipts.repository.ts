import type { ExpiryPrecision, GoodsReceiptQuery, GoodsReceiptStatus } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export interface ReceiptHeader {
  id: string;
  number: string;
  branchId: string;
  status: GoodsReceiptStatus;
  supplier: { id: string; code: string; name: string; isActive: boolean };
  purchaseOrder: { id: string; number: string } | null;
  supplierInvoiceNo: string | null;
  invoiceDate: string | null;
  invoiceTaxAmount: string;
  notes: string | null;
  cancelReason: string | null;
  postedDate: string | null;
  createdAt: string;
  postedAt: string | null;
  postedBy: string | null;
  cancelledAt: string | null;
}

export interface ReceiptLineRow {
  id: string;
  lineNo: number;
  purchaseOrderLineId: string | null;
  productId: string;
  internalCode: string;
  brandName: string;
  productActive: boolean;
  productUnitId: string;
  unitNameEn: string;
  unitNameAm: string | null;
  factor: number;
  unitActive: boolean;
  unitPurchasable: boolean;
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  paidQty: number;
  bonusQty: number;
  unitCost: string;
  lineTotal: string;
  location: { id: string; nameEn: string; nameAm: string };
  locationActive: boolean;
  lotId: string | null;
  bonusLotId: string | null;
}

export interface NewReceiptLine {
  purchaseOrderLineId: string | null;
  productUnitId: string;
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  paidQty: number;
  bonusQty: number;
  unitCost: string;
  lineTotal: string;
  locationId: string;
}

export interface ReceiptHeaderFields {
  supplierId: string;
  purchaseOrderId: string | null;
  supplierInvoiceNo: string | null;
  invoiceDate: string | null;
  invoiceTaxAmount: string;
  notes: string | null;
}

export async function insertReceipt(
  db: Queryable,
  receipt: ReceiptHeaderFields & { number: string; branchId: string; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('goods_receipt')
    .values({
      number: receipt.number,
      branch_id: receipt.branchId,
      supplier_id: receipt.supplierId,
      purchase_order_id: receipt.purchaseOrderId,
      supplier_invoice_no: receipt.supplierInvoiceNo,
      invoice_date: receipt.invoiceDate,
      invoice_tax_amount: receipt.invoiceTaxAmount,
      notes: receipt.notes,
      created_by: receipt.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateReceiptHeader(db: Queryable, receiptId: string, fields: ReceiptHeaderFields) {
  await db
    .updateTable('goods_receipt')
    .set({
      supplier_id: fields.supplierId,
      purchase_order_id: fields.purchaseOrderId,
      supplier_invoice_no: fields.supplierInvoiceNo,
      invoice_date: fields.invoiceDate,
      invoice_tax_amount: fields.invoiceTaxAmount,
      notes: fields.notes,
      updated_at: sql`now()`,
    })
    .where('id', '=', receiptId)
    .execute();
}

/** Replaces a draft's lines, numbered in the given order. */
export async function replaceReceiptLines(
  db: Queryable,
  receiptId: string,
  lines: readonly NewReceiptLine[],
): Promise<void> {
  await db.deleteFrom('goods_receipt_line').where('goods_receipt_id', '=', receiptId).execute();
  if (lines.length === 0) return;
  await db
    .insertInto('goods_receipt_line')
    .values(
      lines.map((line, index) => ({
        goods_receipt_id: receiptId,
        line_no: index + 1,
        purchase_order_line_id: line.purchaseOrderLineId,
        product_unit_id: line.productUnitId,
        batch_no: line.batchNo,
        mfg_date: line.mfgDate,
        expiry_date: line.expiryDate,
        expiry_precision: line.expiryPrecision,
        paid_qty: line.paidQty,
        bonus_qty: line.bonusQty,
        unit_cost: line.unitCost,
        line_total: line.lineTotal,
        location_id: line.locationId,
      })),
    )
    .execute();
}

/** Links each posted line to the lots it became; the receipt is still a draft at this point. */
export async function setLineLots(
  db: Queryable,
  lots: readonly { lineId: string; lotId: string; bonusLotId: string | null }[],
): Promise<void> {
  for (const lot of lots) {
    await db
      .updateTable('goods_receipt_line')
      .set({ lot_id: lot.lotId, bonus_lot_id: lot.bonusLotId })
      .where('id', '=', lot.lineId)
      .execute();
  }
}

export async function markPosted(
  db: Queryable,
  receiptId: string,
  posted: { businessDate: string; userId: string | null },
): Promise<void> {
  const at = sql<Date>`now()`;
  await db
    .updateTable('goods_receipt')
    .set({
      status: 'posted',
      posted_date: posted.businessDate,
      posted_by: posted.userId,
      posted_at: at,
      updated_at: at,
    })
    .where('id', '=', receiptId)
    .execute();
}

export async function markCancelled(db: Queryable, receiptId: string, reason: string): Promise<void> {
  const at = sql<Date>`now()`;
  await db
    .updateTable('goods_receipt')
    .set({ status: 'cancelled', cancel_reason: reason, cancelled_at: at, updated_at: at })
    .where('id', '=', receiptId)
    .execute();
}

function headerQuery(db: Queryable) {
  return db
    .selectFrom('goods_receipt as r')
    .innerJoin('supplier as s', 's.id', 'r.supplier_id')
    .leftJoin('purchase_order as o', 'o.id', 'r.purchase_order_id')
    .leftJoin('app_user as poster', 'poster.id', 'r.posted_by')
    .select([
      'r.id',
      'r.number',
      'r.branch_id as branchId',
      sql<GoodsReceiptStatus>`r.status`.as('status'),
      sql<ReceiptHeader['supplier']>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name,
        'isActive', s.is_active)`.as('supplier'),
      sql<ReceiptHeader['purchaseOrder']>`CASE WHEN o.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', o.id, 'number', o.number) END`.as('purchaseOrder'),
      'r.supplier_invoice_no as supplierInvoiceNo',
      'r.invoice_date as invoiceDate',
      'r.invoice_tax_amount as invoiceTaxAmount',
      'r.notes',
      'r.cancel_reason as cancelReason',
      'r.posted_date as postedDate',
      sql<string>`to_json(r.created_at)#>>'{}'`.as('createdAt'),
      sql<string | null>`to_json(r.posted_at)#>>'{}'`.as('postedAt'),
      'poster.full_name as postedBy',
      sql<string | null>`to_json(r.cancelled_at)#>>'{}'`.as('cancelledAt'),
    ]);
}

/** The receipt, only if it belongs to the branch. `lock`: for the transaction that changes it. */
export async function findReceiptHeader(
  db: Queryable,
  branchId: string,
  receiptId: string,
  lock = false,
): Promise<ReceiptHeader | undefined> {
  let query = headerQuery(db).where('r.id', '=', receiptId).where('r.branch_id', '=', branchId);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF r`);
  return query.executeTakeFirst();
}

export async function findReceiptLines(db: Queryable, receiptId: string): Promise<ReceiptLineRow[]> {
  return db
    .selectFrom('goods_receipt_line as l')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .innerJoin('location as loc', 'loc.id', 'l.location_id')
    .select([
      'l.id',
      'l.line_no as lineNo',
      'l.purchase_order_line_id as purchaseOrderLineId',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'p.is_active as productActive',
      'u.id as productUnitId',
      'u.name_en as unitNameEn',
      'u.name_am as unitNameAm',
      'u.factor',
      'u.is_active as unitActive',
      'u.is_purchasable as unitPurchasable',
      'l.batch_no as batchNo',
      'l.mfg_date as mfgDate',
      'l.expiry_date as expiryDate',
      sql<ExpiryPrecision>`l.expiry_precision`.as('expiryPrecision'),
      'l.paid_qty as paidQty',
      'l.bonus_qty as bonusQty',
      'l.unit_cost as unitCost',
      'l.line_total as lineTotal',
      sql<ReceiptLineRow['location']>`jsonb_build_object('id', loc.id, 'nameEn', loc.name_en,
        'nameAm', loc.name_am)`.as('location'),
      'loc.is_active as locationActive',
      'l.lot_id as lotId',
      'l.bonus_lot_id as bonusLotId',
    ])
    .where('l.goods_receipt_id', '=', receiptId)
    .orderBy('l.line_no')
    .execute();
}

/** Whether another posted receipt of the supplier carries this invoice number (any letter case). */
export async function invoiceReceived(
  db: Queryable,
  supplierId: string,
  invoiceNo: string,
  exceptReceiptId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('goods_receipt')
    .select('id')
    .where('supplier_id', '=', supplierId)
    .where('status', '=', 'posted')
    .where(sql<boolean>`upper(supplier_invoice_no) = upper(${invoiceNo})`)
    .where('id', '<>', exceptReceiptId)
    .executeTakeFirst();
  return row !== undefined;
}

export interface ReceiptListRow {
  id: string;
  number: string;
  status: GoodsReceiptStatus;
  supplier: { id: string; code: string; name: string };
  purchaseOrder: { id: string; number: string } | null;
  supplierInvoiceNo: string | null;
  invoiceDate: string | null;
  postedDate: string | null;
  lines: number;
  total: string;
  createdAt: string;
}

export async function findReceipts(
  db: Queryable,
  branchId: string,
  query: GoodsReceiptQuery,
): Promise<{ receipts: ReceiptListRow[]; total: number }> {
  let base = db.selectFrom('goods_receipt as r').where('r.branch_id', '=', branchId);
  if (query.status !== 'all') base = base.where('r.status', '=', query.status);
  if (query.supplierId) base = base.where('r.supplier_id', '=', query.supplierId);
  if (query.purchaseOrderId) base = base.where('r.purchase_order_id', '=', query.purchaseOrderId);
  const [{ total }] = (await base.select(sql<string>`count(*)`.as('total')).execute()) as [{ total: string }];
  const receipts = await base
    .innerJoin('supplier as s', 's.id', 'r.supplier_id')
    .leftJoin('purchase_order as o', 'o.id', 'r.purchase_order_id')
    .select([
      'r.id',
      'r.number',
      sql<GoodsReceiptStatus>`r.status`.as('status'),
      sql<ReceiptListRow['supplier']>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      sql<ReceiptListRow['purchaseOrder']>`CASE WHEN o.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', o.id, 'number', o.number) END`.as('purchaseOrder'),
      'r.supplier_invoice_no as supplierInvoiceNo',
      'r.invoice_date as invoiceDate',
      'r.posted_date as postedDate',
      sql<number>`(SELECT count(*)::int FROM goods_receipt_line l WHERE l.goods_receipt_id = r.id)`.as('lines'),
      sql<string>`(SELECT coalesce(sum(l.line_total), 0)::numeric(16, 2)::text FROM goods_receipt_line l
        WHERE l.goods_receipt_id = r.id)`.as('total'),
      sql<string>`to_json(r.created_at)#>>'{}'`.as('createdAt'),
    ])
    .orderBy('r.created_at', 'desc')
    .orderBy('r.number', 'desc')
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .execute();
  return { receipts, total: Number(total) };
}

/** The order lines of an order, with their product, for receiving against them. */
export async function findOrderLinesForReceiving(
  db: Queryable,
  orderId: string,
): Promise<{ id: string; productId: string; quantity: number; factor: number; receivedBaseQty: number }[]> {
  return db
    .selectFrom('purchase_order_line as l')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .select(['l.id', 'u.product_id as productId', 'l.quantity', 'u.factor', 'l.received_base_qty as receivedBaseQty'])
    .where('l.purchase_order_id', '=', orderId)
    .orderBy('l.line_no')
    .execute();
}

/** Number and supplier of these receipts: what the batch trace shows of the receipt that brought a lot in. */
export async function findReceiptRefs(
  db: Queryable,
  ids: readonly string[],
): Promise<Map<string, { number: string; party: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('goods_receipt as r')
    .innerJoin('supplier as s', 's.id', 'r.supplier_id')
    .select(['r.id', 'r.number', 's.name as party'])
    .where('r.id', 'in', [...ids])
    .execute();
  return new Map(rows.map((row) => [row.id, { number: row.number, party: row.party }]));
}
