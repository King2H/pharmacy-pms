import type { BatchAction, BatchQuery, BatchSummary, ExpiryPrecision, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

type BatchStatus = StockLot['batchStatus'];
type LocationRef = StockLot['location'];

const productJson = sql<BatchSummary['product']>`jsonb_build_object('id', p.id, 'internalCode', p.internal_code,
  'brandName', p.brand_name)`;
const locationJson = sql<LocationRef>`jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am,
  'kind', loc.kind)`;

/** The batches, with what the branch holds of each, newest first; `search` matches batch number or product. */
export async function findBatches(
  db: Queryable,
  branchId: string,
  query: BatchQuery,
): Promise<{ batches: BatchSummary[]; total: number }> {
  const search = query.search ? `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = sql`(${query.status} = 'all' OR b.status = ${query.status})
    AND (${search}::text IS NULL OR b.batch_no ILIKE ${search} OR p.brand_name ILIKE ${search}
         OR p.internal_code ILIKE ${search})`;
  const [count, rows] = await Promise.all([
    sql<{ total: number }>`SELECT count(*)::int AS total FROM batch b JOIN product p ON p.id = b.product_id
      WHERE ${where}`.execute(db),
    sql<BatchSummary>`
      SELECT b.id, ${productJson} AS product, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
        b.expiry_precision AS "expiryPrecision", b.status,
        coalesce((SELECT sum(sb.qty_on_hand)::int FROM lot l JOIN stock_balance sb ON sb.lot_id = l.id
                  WHERE l.batch_id = b.id AND sb.branch_id = ${branchId}), 0) AS "onHand"
      FROM batch b JOIN product p ON p.id = b.product_id
      WHERE ${where}
      ORDER BY b.created_at DESC, b.id DESC
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`.execute(db),
  ]);
  return { batches: rows.rows, total: count.rows[0]?.total ?? 0 };
}

export interface BatchRow {
  id: string;
  product: BatchSummary['product'];
  batchNo: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  mfgDate: string | null;
  status: BatchStatus;
}

const batchColumns = sql`b.id, ${productJson} AS product, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
  b.expiry_precision AS "expiryPrecision", b.mfg_date::text AS "mfgDate", b.status`;

/** One batch. `lock`: for the transaction that changes its status. */
export async function findBatch(db: Queryable, batchId: string, lock = false): Promise<BatchRow | undefined> {
  const rows = await sql<BatchRow>`SELECT ${batchColumns} FROM batch b JOIN product p ON p.id = b.product_id
    WHERE b.id = ${batchId} ${lock ? sql`FOR UPDATE OF b` : sql``}`.execute(db);
  return rows.rows[0];
}

/** A product's batches with these numbers (every expiry), locked for a recall. */
export async function findProductBatches(
  db: Queryable,
  productId: string,
  batchNos: readonly string[],
): Promise<BatchRow[]> {
  const rows = await sql<BatchRow>`SELECT ${batchColumns} FROM batch b JOIN product p ON p.id = b.product_id
    WHERE b.product_id = ${productId} AND b.batch_no = any(${[...batchNos]}::text[])
    ORDER BY b.batch_no, b.expiry_date
    FOR UPDATE OF b`.execute(db);
  return rows.rows;
}

export async function setBatchStatus(db: Queryable, batchIds: readonly string[], status: BatchStatus): Promise<void> {
  if (batchIds.length === 0) return;
  await db
    .updateTable('batch')
    .set({ status })
    .where('id', 'in', [...batchIds])
    .execute();
}

export interface NewBatchEvent {
  batchId: string;
  branchId: string;
  action: BatchAction;
  reason: string;
  reference: string | null;
  recallId: string | null;
  userId: string | null;
}

export async function insertBatchEvents(db: Queryable, events: readonly NewBatchEvent[]): Promise<void> {
  if (events.length === 0) return;
  await db
    .insertInto('batch_block')
    .values(
      events.map((event) => ({
        batch_id: event.batchId,
        branch_id: event.branchId,
        action: event.action,
        reason: event.reason,
        reference: event.reference,
        batch_recall_id: event.recallId,
        created_by: event.userId,
      })),
    )
    .execute();
}

export interface BatchEventRow {
  action: BatchAction;
  reason: string;
  reference: string | null;
  recall: { id: string; number: string } | null;
  by: string | null;
  at: string;
}

/** Every change of the batch's status, oldest first. */
export async function findBatchHistory(db: Queryable, batchId: string): Promise<BatchEventRow[]> {
  const rows = await sql<BatchEventRow>`
    SELECT e.action, e.reason, coalesce(e.reference, r.reference) AS reference,
      CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'number', r.number) END AS recall,
      u.full_name AS by, to_json(e.created_at)#>>'{}' AS at
    FROM batch_block e
    LEFT JOIN batch_recall r ON r.id = e.batch_recall_id
    LEFT JOIN app_user u ON u.id = e.created_by
    WHERE e.batch_id = ${batchId}
    ORDER BY e.created_at, e.id`.execute(db);
  return rows.rows;
}

export interface BatchLotRow {
  lotId: string;
  source: StockLot['source'];
  receivedAt: string;
  docType: string;
  docId: string;
  onHand: number;
}

/** Where the batch came from: its lots at the branch, oldest first. */
export async function findBatchLots(db: Queryable, branchId: string, batchId: string): Promise<BatchLotRow[]> {
  const rows = await sql<BatchLotRow>`
    SELECT l.id AS "lotId", l.source, to_json(l.received_at)#>>'{}' AS "receivedAt", l.doc_type AS "docType",
      l.doc_id AS "docId",
      coalesce((SELECT sum(sb.qty_on_hand)::int FROM stock_balance sb WHERE sb.lot_id = l.id), 0) AS "onHand"
    FROM lot l
    WHERE l.batch_id = ${batchId} AND l.branch_id = ${branchId}
    ORDER BY l.received_at, l.id`.execute(db);
  return rows.rows;
}

/** Where the batch is now at the branch: lot by location, with stock. */
export async function findBatchStock(
  db: Queryable,
  branchId: string,
  batchId: string,
): Promise<{ lotId: string; location: LocationRef; quantity: number }[]> {
  const rows = await sql<{ lotId: string; location: LocationRef; quantity: number }>`
    SELECT sb.lot_id AS "lotId", ${locationJson} AS location, sb.qty_on_hand AS quantity
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE l.batch_id = ${batchId} AND sb.branch_id = ${branchId} AND sb.qty_on_hand > 0
    ORDER BY loc.kind, loc.name_en`.execute(db);
  return rows.rows;
}

export interface BatchMovementRow {
  lotId: string;
  businessDate: string;
  at: string;
  movementType: string;
  location: LocationRef;
  quantity: number;
  docType: string;
  docId: string;
}

/** Where the batch went at the branch: every movement of its lots, oldest first. */
export async function findBatchMovements(
  db: Queryable,
  branchId: string,
  batchId: string,
): Promise<BatchMovementRow[]> {
  const rows = await sql<BatchMovementRow>`
    SELECT m.lot_id AS "lotId", m.business_date::text AS "businessDate", to_json(m.created_at)#>>'{}' AS at,
      m.movement_type AS "movementType", ${locationJson} AS location, m.qty_delta AS quantity,
      m.doc_type AS "docType", m.doc_id AS "docId"
    FROM stock_movement m
    JOIN lot l ON l.id = m.lot_id
    JOIN location loc ON loc.id = m.location_id
    WHERE l.batch_id = ${batchId} AND m.branch_id = ${branchId}
    ORDER BY m.created_at, m.id`.execute(db);
  return rows.rows;
}

/** What a recall must move to Quarantine at the branch: stock of these batches anywhere else. */
export async function findStockOutsideQuarantine(
  db: Queryable,
  branchId: string,
  batchIds: readonly string[],
): Promise<{ lotId: string; locationId: string; quantity: number; unitCost: string }[]> {
  if (batchIds.length === 0) return [];
  const rows = await sql<{ lotId: string; locationId: string; quantity: number; unitCost: string }>`
    SELECT sb.lot_id AS "lotId", sb.location_id AS "locationId", sb.qty_on_hand AS quantity,
      l.unit_cost::text AS "unitCost"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE sb.branch_id = ${branchId} AND l.batch_id = any(${[...batchIds]}::uuid[]) AND sb.qty_on_hand > 0
      AND loc.kind <> 'quarantine'
    ORDER BY sb.lot_id, sb.location_id`.execute(db);
  return rows.rows;
}

// ── Recalls ──────────────────────────────────────────────────────────────────

export async function insertRecall(
  db: Queryable,
  recall: {
    number: string;
    branchId: string;
    productId: string;
    reference: string;
    reason: string;
    userId: string | null;
    batchIds: readonly string[];
  },
): Promise<string> {
  const { id } = await db
    .insertInto('batch_recall')
    .values({
      number: recall.number,
      branch_id: recall.branchId,
      product_id: recall.productId,
      reference: recall.reference,
      reason: recall.reason,
      created_by: recall.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('batch_recall_batch')
    .values(recall.batchIds.map((batchId) => ({ batch_recall_id: id, batch_id: batchId })))
    .execute();
  return id;
}

export interface RecallRow {
  id: string;
  number: string;
  product: BatchSummary['product'];
  reference: string;
  reason: string;
  createdAt: string;
  createdBy: string | null;
}

export async function findRecall(db: Queryable, recallId: string): Promise<RecallRow | undefined> {
  const rows = await sql<RecallRow>`
    SELECT r.id, r.number, ${productJson} AS product, r.reference, r.reason,
      to_json(r.created_at)#>>'{}' AS "createdAt", u.full_name AS "createdBy"
    FROM batch_recall r
    JOIN product p ON p.id = r.product_id
    LEFT JOIN app_user u ON u.id = r.created_by
    WHERE r.id = ${recallId}`.execute(db);
  return rows.rows[0];
}

export async function findRecallBatches(
  db: Queryable,
  recallId: string,
): Promise<{ id: string; batchNo: string; expiryDate: string; expiryPrecision: ExpiryPrecision }[]> {
  const rows = await sql<{ id: string; batchNo: string; expiryDate: string; expiryPrecision: ExpiryPrecision }>`
    SELECT b.id, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.expiry_precision AS "expiryPrecision"
    FROM batch_recall_batch rb JOIN batch b ON b.id = rb.batch_id
    WHERE rb.batch_recall_id = ${recallId}
    ORDER BY b.batch_no, b.expiry_date`.execute(db);
  return rows.rows;
}

/** What the recall moved: each line out of a location, and the Quarantine it went to. */
export async function findRecallMoves(
  db: Queryable,
  recallId: string,
): Promise<{ lotId: string; batchNo: string; from: LocationRef; to: LocationRef; quantity: number }[]> {
  const rows = await sql<{ lotId: string; batchNo: string; from: LocationRef; to: LocationRef; quantity: number }>`
    SELECT o.lot_id AS "lotId", b.batch_no AS "batchNo", ${locationJson} AS "from",
      (SELECT jsonb_build_object('id', q.id, 'nameEn', q.name_en, 'nameAm', q.name_am, 'kind', q.kind)
       FROM stock_movement i JOIN location q ON q.id = i.location_id
       WHERE i.doc_type = 'RCL' AND i.doc_id = o.doc_id AND i.doc_line_id = o.doc_line_id
         AND i.movement_type = 'transfer_in') AS "to",
      -o.qty_delta AS quantity
    FROM stock_movement o
    JOIN lot l ON l.id = o.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN location loc ON loc.id = o.location_id
    WHERE o.doc_type = 'RCL' AND o.doc_id = ${recallId} AND o.movement_type = 'transfer_out'
    ORDER BY b.batch_no, loc.name_en`.execute(db);
  return rows.rows;
}

export async function findRecalls(
  db: Queryable,
  page: { page: number; pageSize: number },
): Promise<{ recalls: (Omit<RecallRow, 'reason' | 'createdBy'> & { batches: number })[]; total: number }> {
  const [count, rows] = await Promise.all([
    sql<{ total: number }>`SELECT count(*)::int AS total FROM batch_recall`.execute(db),
    sql<Omit<RecallRow, 'reason' | 'createdBy'> & { batches: number }>`
      SELECT r.id, r.number, ${productJson} AS product, r.reference, to_json(r.created_at)#>>'{}' AS "createdAt",
        (SELECT count(*)::int FROM batch_recall_batch rb WHERE rb.batch_recall_id = r.id) AS batches
      FROM batch_recall r JOIN product p ON p.id = r.product_id
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`.execute(db),
  ]);
  return { recalls: rows.rows, total: count.rows[0]?.total ?? 0 };
}

// ── Document references (the trace report's links) ──────────────────────────

/** The numbers of the inventory's own documents with these ids. */
export async function findInventoryDocumentNumbers(
  db: Queryable,
  docType: 'OPN' | 'TRF' | 'RCL' | 'ADJ' | 'CNT' | 'EXQ' | 'DSP' | 'BCR',
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const table = {
    OPN: sql`opening_stock`,
    TRF: sql`stock_transfer`,
    RCL: sql`batch_recall`,
    ADJ: sql`stock_adjustment`,
    CNT: sql`stock_count`,
    EXQ: sql`expiry_quarantine`,
    DSP: sql`disposal`,
    BCR: sql`batch_correction`,
  }[docType];
  const rows = await sql<{ id: string; number: string }>`SELECT id, number FROM ${table}
    WHERE id = any(${[...ids]}::uuid[])`.execute(db);
  return new Map(rows.rows.map((row) => [row.id, row.number]));
}
