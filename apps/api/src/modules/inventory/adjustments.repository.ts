import type {
  AdjustmentReason,
  StockAdjustmentLine,
  StockAdjustmentQuery,
  StockAdjustmentSummary,
  StockLot,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import { batchKey, type BatchKey } from './ledger.repository.js';

export interface AdjustmentLot {
  lotId: string;
  locationId: string;
  productId: string;
  expiryDate: string;
  batchStatus: StockLot['batchStatus'];
  unitCost: string;
  /** Base units of the lot at that location. */
  available: number;
}

export const lotAtKey = (lotId: string, locationId: string) => `${lotId}|${locationId}`;

/** The branch's lots among these, each with what it holds at the location named with it (others are left out). */
export async function findAdjustmentLots(
  db: Queryable,
  branchId: string,
  pairs: readonly { lotId: string; locationId: string }[],
): Promise<Map<string, AdjustmentLot>> {
  if (pairs.length === 0) return new Map();
  const rows = await sql<AdjustmentLot>`
    SELECT l.id AS "lotId", p.location_id AS "locationId", b.product_id AS "productId",
      b.expiry_date::text AS "expiryDate", b.status AS "batchStatus", l.unit_cost::text AS "unitCost",
      coalesce(sb.qty_on_hand, 0) AS available
    FROM unnest(${pairs.map((pair) => pair.lotId)}::uuid[], ${pairs.map((pair) => pair.locationId)}::uuid[])
      AS p(lot_id, location_id)
    JOIN lot l ON l.id = p.lot_id AND l.branch_id = ${branchId}
    JOIN batch b ON b.id = l.batch_id
    LEFT JOIN stock_balance sb ON sb.lot_id = l.id AND sb.location_id = p.location_id`.execute(db);
  return new Map(rows.rows.map((row) => [lotAtKey(row.lotId, row.locationId), row]));
}

/** The status of those of these batches that exist, by `batchKey`. */
export async function findBatchStatuses(
  db: Queryable,
  batches: readonly BatchKey[],
): Promise<Map<string, StockLot['batchStatus']>> {
  if (batches.length === 0) return new Map();
  const rows = await sql<BatchKey & { status: StockLot['batchStatus'] }>`
    SELECT b.product_id AS "productId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.status
    FROM unnest(${batches.map((b) => b.productId)}::uuid[], ${batches.map((b) => b.batchNo)}::text[],
      ${batches.map((b) => b.expiryDate)}::date[]) AS k(product_id, batch_no, expiry_date)
    JOIN batch b USING (product_id, batch_no, expiry_date)`.execute(db);
  return new Map(rows.rows.map((row) => [batchKey(row), row.status]));
}

export async function insertAdjustment(
  db: Queryable,
  adjustment: {
    id: string;
    number: string;
    branchId: string;
    reason: AdjustmentReason;
    note: string;
    businessDate: string;
    value: string;
    approvalId: string | null;
    userId: string | null;
  },
): Promise<void> {
  await db
    .insertInto('stock_adjustment')
    .values({
      id: adjustment.id,
      number: adjustment.number,
      branch_id: adjustment.branchId,
      reason: adjustment.reason,
      note: adjustment.note,
      business_date: adjustment.businessDate,
      value: adjustment.value,
      approval_id: adjustment.approvalId,
      created_by: adjustment.userId,
    })
    .execute();
}

export interface NewAdjustmentLine {
  id: string;
  lotId: string;
  locationId: string;
  productUnitId: string;
  quantity: number;
  baseQuantity: number;
  unitCost: string;
}

export async function insertAdjustmentLines(
  db: Queryable,
  adjustmentId: string,
  lines: readonly NewAdjustmentLine[],
): Promise<void> {
  await db
    .insertInto('stock_adjustment_line')
    .values(
      lines.map((line, index) => ({
        id: line.id,
        stock_adjustment_id: adjustmentId,
        line_no: index + 1,
        lot_id: line.lotId,
        location_id: line.locationId,
        product_unit_id: line.productUnitId,
        quantity: line.quantity,
        base_quantity: line.baseQuantity,
        unit_cost: line.unitCost,
      })),
    )
    .execute();
}

/** With costs: the service leaves them out for those who may not see them. */
export interface AdjustmentHeader extends Omit<StockAdjustmentSummary, 'lines' | 'value'> {
  value: string;
  note: string;
  approvalReason: string | null;
}

function summaries(db: Queryable, branchId: string) {
  return db
    .selectFrom('stock_adjustment as a')
    .leftJoin('app_user as creator', 'creator.id', 'a.created_by')
    .leftJoin('approval as ap', 'ap.id', 'a.approval_id')
    .leftJoin('app_user as approver', 'approver.id', 'ap.approved_by')
    .select([
      'a.id',
      'a.number',
      sql<AdjustmentReason>`a.reason`.as('reason'),
      sql<string>`a.business_date::text`.as('businessDate'),
      sql<string>`a.value::text`.as('value'),
      'creator.full_name as createdBy',
      sql<string>`to_json(a.created_at)#>>'{}'`.as('createdAt'),
      'approver.full_name as approvedBy',
    ])
    .where('a.branch_id', '=', branchId);
}

/** The adjustment, only if it belongs to the branch. */
export async function findAdjustmentHeader(
  db: Queryable,
  branchId: string,
  adjustmentId: string,
): Promise<AdjustmentHeader | undefined> {
  return summaries(db, branchId)
    .select(['a.note', 'ap.reason as approvalReason'])
    .where('a.id', '=', adjustmentId)
    .executeTakeFirst();
}

export type AdjustmentLineRow = Omit<StockAdjustmentLine, 'unitCost' | 'value'> & { unitCost: string; value: string };

export async function findAdjustmentLines(db: Queryable, adjustmentId: string): Promise<AdjustmentLineRow[]> {
  const rows = await sql<AdjustmentLineRow>`
    SELECT al.line_no AS "lineNo",
      jsonb_build_object('id', l.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision, 'batchStatus', b.status, 'source', l.source) AS lot,
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
      jsonb_build_object('id', u.id, 'nameEn', u.name_en, 'nameAm', u.name_am, 'factor', u.factor) AS unit,
      al.quantity, al.base_quantity AS "baseQuantity", al.unit_cost::text AS "unitCost",
      (al.base_quantity * al.unit_cost)::text AS value
    FROM stock_adjustment_line al
    JOIN lot l ON l.id = al.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN location loc ON loc.id = al.location_id
    JOIN product_unit u ON u.id = al.product_unit_id
    WHERE al.stock_adjustment_id = ${adjustmentId}
    ORDER BY al.line_no`.execute(db);
  return rows.rows;
}

export type AdjustmentSummaryRow = Omit<StockAdjustmentSummary, 'value'> & { value: string };

/** The branch's adjustments, newest first. */
export async function findAdjustments(
  db: Queryable,
  branchId: string,
  query: StockAdjustmentQuery,
): Promise<{ adjustments: AdjustmentSummaryRow[]; total: number }> {
  let base = summaries(db, branchId);
  if (query.reason !== 'all') base = base.where('a.reason', '=', query.reason);
  const [adjustments, count] = await Promise.all([
    base
      .select(
        sql<number>`(SELECT count(*)::int FROM stock_adjustment_line al WHERE al.stock_adjustment_id = a.id)`.as(
          'lines',
        ),
      )
      .orderBy('a.created_at', 'desc')
      .orderBy('a.id', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    base
      .clearSelect()
      .select(sql<number>`count(*)::int`.as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { adjustments, total: count.total };
}
