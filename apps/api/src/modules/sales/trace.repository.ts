import type { BatchSale, BatchSales, SaleTrace } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The number of the document that brought a lot `l` in, by its ledger type. */
const lotDocumentNumber = sql<string | null>`
  CASE l.doc_type
    WHEN 'OPN' THEN (SELECT x.number FROM opening_stock x WHERE x.id = l.doc_id)
    WHEN 'GRN' THEN (SELECT x.number FROM goods_receipt x WHERE x.id = l.doc_id)
    WHEN 'SRT' THEN (SELECT x.number FROM sale_return x WHERE x.id = l.doc_id)
    WHEN 'ADJ' THEN (SELECT x.number FROM stock_adjustment x WHERE x.id = l.doc_id)
    WHEN 'CNT' THEN (SELECT x.number FROM stock_count x WHERE x.id = l.doc_id)
  END`;

export type TracedBatch = BatchSales['batch'];
type BatchRef = BatchSales['linkedBatches'][number];

/** A batch with its product, if it exists. */
export async function findTracedBatch(db: Queryable, batchId: string): Promise<TracedBatch | undefined> {
  const rows = await sql<TracedBatch>`
    SELECT b.id, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.expiry_precision AS "expiryPrecision",
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product
    FROM batch b JOIN product p ON p.id = b.product_id
    WHERE b.id = ${batchId}`.execute(db);
  return rows.rows[0];
}

/**
 * The lots at the branch that hold the batch's stock: its own, and those linked to them by a batch correction (#167),
 * the lots of one chain sharing their origin. A sale under a mistyped batch is found from the corrected one, and back.
 */
const tracedLots = (branchId: string, batchId: string) => sql`
  SELECT l.id, l.batch_id FROM lot l
  WHERE l.branch_id = ${branchId} AND (l.batch_id = ${batchId} OR coalesce(l.origin_lot_id, l.id) IN (
    SELECT coalesce(o.origin_lot_id, o.id) FROM lot o WHERE o.batch_id = ${batchId} AND o.branch_id = ${branchId}))`;

/** Other batches that hold the batch's stock at the branch, by a batch correction (#167). */
export async function findLinkedBatches(db: Queryable, branchId: string, batchId: string): Promise<BatchRef[]> {
  const rows = await sql<BatchRef>`
    SELECT DISTINCT b.id, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
      b.expiry_precision AS "expiryPrecision"
    FROM (${tracedLots(branchId, batchId)}) t JOIN batch b ON b.id = t.batch_id
    WHERE b.id <> ${batchId}
    ORDER BY "batchNo", "expiryDate"`.execute(db);
  return rows.rows;
}

/**
 * Forward trace: every sale at the branch that took the batch (or its stock under a linked batch), newest first, from
 * the ledger. A sale's void and its
 * returns are what came back of it. The patient is named only `withPatient`.
 */
export async function findBatchSales(
  db: Queryable,
  branchId: string,
  batchId: string,
  withPatient: boolean,
): Promise<BatchSale[]> {
  const rows = await sql<BatchSale>`
    WITH moved AS (
      SELECT CASE m.doc_type WHEN 'SRT' THEN (SELECT r.sale_id FROM sale_return r WHERE r.id = m.doc_id)
        ELSE m.doc_id END AS sale_id, m.doc_type, m.qty_delta, b.batch_no
      FROM stock_movement m
      JOIN (${tracedLots(branchId, batchId)}) t ON t.id = m.lot_id
      JOIN batch b ON b.id = t.batch_id
      WHERE m.branch_id = ${branchId} AND m.doc_type IN ('SAL', 'VOD', 'SRT')
    ),
    per_sale AS (
      SELECT sale_id, coalesce(sum(-qty_delta) FILTER (WHERE doc_type = 'SAL'), 0)::int AS given,
        coalesce(sum(qty_delta) FILTER (WHERE doc_type <> 'SAL'), 0)::int AS returned,
        array_agg(DISTINCT batch_no ORDER BY batch_no) AS batch_nos
      FROM moved GROUP BY sale_id
    )
    SELECT jsonb_build_object('id', s.id, 'number', s.number) AS sale, s.business_date::text AS "businessDate",
      ps.given, ps.returned, ps.batch_nos AS "batchNos", EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id) AS voided,
      CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name,
        'phone', c.phone) END AS customer,
      CASE WHEN rx.id IS NULL THEN NULL ELSE jsonb_build_object('id', rx.id, 'number', rx.number) END AS prescription,
      CASE WHEN ${withPatient} AND pt.id IS NOT NULL THEN jsonb_build_object('id', pt.id, 'code', pt.code,
        'fullName', pt.full_name, 'phone', pt.phone) END AS patient
    FROM per_sale ps
    JOIN sale s ON s.id = ps.sale_id
    LEFT JOIN customer c ON c.id = s.customer_id
    LEFT JOIN prescription rx ON rx.id = s.prescription_id
    LEFT JOIN patient pt ON pt.id = rx.patient_id
    ORDER BY s.business_date DESC, s.created_at DESC, s.id`.execute(db);
  return rows.rows;
}

/** A sale of the branch, if it exists there. */
export async function findTracedSale(
  db: Queryable,
  branchId: string,
  saleId: string,
): Promise<SaleTrace['sale'] | undefined> {
  const rows = await sql<SaleTrace['sale']>`
    SELECT s.id, s.number, s.business_date::text AS "businessDate"
    FROM sale s WHERE s.id = ${saleId} AND s.branch_id = ${branchId}`.execute(db);
  return rows.rows[0];
}

type TracedLot = SaleTrace['lines'][number]['lots'][number];

/**
 * Backward trace: each line of a sale with the lots it took, how each lot came in, and the goods receipts and
 * suppliers of its batch at the branch.
 */
export async function findSaleLineLots(db: Queryable, branchId: string, saleId: string): Promise<SaleTrace['lines']> {
  const rows = await sql<{ lineNo: number; product: SaleTrace['lines'][number]['product'] } & TracedLot>`
    SELECT sl.line_no AS "lineNo",
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      l.id AS "lotId",
      jsonb_build_object('id', b.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision) AS batch,
      sum(sll.base_quantity)::int AS quantity, l.source,
      jsonb_build_object('type', l.doc_type, 'id', l.doc_id, 'number', ${lotDocumentNumber},
        'party', CASE l.doc_type WHEN 'GRN' THEN (SELECT su.name FROM goods_receipt g JOIN supplier su
          ON su.id = g.supplier_id WHERE g.id = l.doc_id) END) AS document,
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'document', jsonb_build_object('type', 'GRN', 'id', g.id, 'number', g.number, 'party', su.name),
          'receivedOn', g.posted_date,
          'supplier', jsonb_build_object('id', su.id, 'code', su.code, 'name', su.name),
          'supplierInvoiceNo', g.supplier_invoice_no) ORDER BY g.posted_date, g.number)
        FROM (SELECT DISTINCT rl.doc_id FROM lot rl
          WHERE rl.batch_id = b.id AND rl.branch_id = ${branchId} AND rl.doc_type = 'GRN') receipt
        JOIN goods_receipt g ON g.id = receipt.doc_id
        JOIN supplier su ON su.id = g.supplier_id
      ), '[]'::jsonb) AS receipts
    FROM sale_line sl
    JOIN product p ON p.id = sl.product_id
    JOIN sale_line_lot sll ON sll.sale_line_id = sl.id
    JOIN lot l ON l.id = sll.lot_id
    JOIN batch b ON b.id = l.batch_id
    WHERE sl.sale_id = ${saleId} AND l.branch_id = ${branchId}
    GROUP BY sl.line_no, p.id, l.id, b.id
    ORDER BY sl.line_no, b.expiry_date, b.batch_no, l.id`.execute(db);
  const lines: SaleTrace['lines'] = [];
  for (const { lineNo, product, ...lot } of rows.rows) {
    let line = lines.at(-1);
    if (line?.lineNo !== lineNo) {
      line = { lineNo, product, lots: [] };
      lines.push(line);
    }
    line.lots.push(lot);
  }
  return lines;
}
