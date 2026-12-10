import type {
  ExpiryPrecision,
  StockLot,
  StockTransferLine,
  StockTransferQuery,
  StockTransferStatus,
  StockTransferSummary,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

type TransferLocation = StockTransferSummary['from'];

const locationJson = (alias: string) =>
  sql<TransferLocation>`jsonb_build_object('id', ${sql.ref(`${alias}.id`)}, 'nameEn', ${sql.ref(`${alias}.name_en`)},
    'nameAm', ${sql.ref(`${alias}.name_am`)}, 'kind', ${sql.ref(`${alias}.kind`)})`;

export interface TransferHeader {
  id: string;
  number: string;
  status: StockTransferStatus;
  from: TransferLocation;
  to: TransferLocation;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  postedDate: string | null;
  postedAt: string | null;
  postedBy: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
}

/** The transfer, only if it belongs to the branch. `lock`: for the transaction that changes it. */
export async function findTransferHeader(
  db: Queryable,
  branchId: string,
  transferId: string,
  lock = false,
): Promise<TransferHeader | undefined> {
  let query = db
    .selectFrom('stock_transfer as t')
    .innerJoin('location as f', 'f.id', 't.from_location_id')
    .innerJoin('location as d', 'd.id', 't.to_location_id')
    .leftJoin('app_user as creator', 'creator.id', 't.created_by')
    .leftJoin('app_user as poster', 'poster.id', 't.posted_by')
    .select([
      't.id',
      't.number',
      sql<StockTransferStatus>`t.status`.as('status'),
      locationJson('f').as('from'),
      locationJson('d').as('to'),
      't.notes',
      sql<string>`to_json(t.created_at)#>>'{}'`.as('createdAt'),
      'creator.full_name as createdBy',
      sql<string | null>`t.posted_date::text`.as('postedDate'),
      sql<string | null>`to_json(t.posted_at)#>>'{}'`.as('postedAt'),
      'poster.full_name as postedBy',
      't.cancel_reason as cancelReason',
      sql<string | null>`to_json(t.cancelled_at)#>>'{}'`.as('cancelledAt'),
    ])
    .where('t.id', '=', transferId)
    .where('t.branch_id', '=', branchId);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF t`);
  return query.executeTakeFirst();
}

export type TransferLineRow = StockTransferLine & { id: string; unitCost: string };

/** A transfer's lines, with what each lot holds at the source location now. */
export async function findTransferLines(
  db: Queryable,
  transferId: string,
  fromLocationId: string,
): Promise<TransferLineRow[]> {
  const rows = await sql<TransferLineRow>`
    SELECT tl.id, tl.line_no AS "lineNo",
      jsonb_build_object('id', l.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision, 'batchStatus', b.status) AS lot,
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      jsonb_build_object('id', u.id, 'nameEn', u.name_en, 'nameAm', u.name_am, 'factor', u.factor) AS unit,
      tl.quantity, tl.base_quantity AS "baseQuantity",
      coalesce(sb.qty_on_hand, 0) AS available,
      l.unit_cost::text AS "unitCost"
    FROM stock_transfer_line tl
    JOIN lot l ON l.id = tl.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN product_unit u ON u.id = tl.product_unit_id
    LEFT JOIN stock_balance sb ON sb.lot_id = l.id AND sb.location_id = ${fromLocationId}
    WHERE tl.stock_transfer_id = ${transferId}
    ORDER BY tl.line_no`.execute(db);
  return rows.rows;
}

export interface TransferLot {
  lotId: string;
  productId: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  batchStatus: StockLot['batchStatus'];
  /** Base units of the lot at the location asked about. */
  available: number;
}

/** The branch's lots among these ids (others are left out), with what each holds at the location. */
export async function findLotsAt(
  db: Queryable,
  branchId: string,
  locationId: string,
  lotIds: readonly string[],
): Promise<Map<string, TransferLot>> {
  if (lotIds.length === 0) return new Map();
  const rows = await sql<TransferLot>`
    SELECT l.id AS "lotId", b.product_id AS "productId", b.expiry_date::text AS "expiryDate",
      b.expiry_precision AS "expiryPrecision", b.status AS "batchStatus", coalesce(sb.qty_on_hand, 0) AS available
    FROM lot l
    JOIN batch b ON b.id = l.batch_id
    LEFT JOIN stock_balance sb ON sb.lot_id = l.id AND sb.location_id = ${locationId}
    WHERE l.branch_id = ${branchId} AND l.id = any(${[...lotIds]}::uuid[])`.execute(db);
  return new Map(rows.rows.map((row) => [row.lotId, row]));
}

export interface TransferFields {
  fromLocationId: string;
  toLocationId: string;
  notes: string | null;
}

export async function insertTransfer(
  db: Queryable,
  transfer: TransferFields & { number: string; branchId: string; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('stock_transfer')
    .values({
      number: transfer.number,
      branch_id: transfer.branchId,
      from_location_id: transfer.fromLocationId,
      to_location_id: transfer.toLocationId,
      notes: transfer.notes,
      created_by: transfer.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateTransfer(db: Queryable, transferId: string, fields: TransferFields): Promise<void> {
  await db
    .updateTable('stock_transfer')
    .set({ from_location_id: fields.fromLocationId, to_location_id: fields.toLocationId, notes: fields.notes })
    .where('id', '=', transferId)
    .execute();
}

export interface NewTransferLine {
  lotId: string;
  productUnitId: string;
  quantity: number;
  baseQuantity: number;
}

/** Replaces a draft's lines, numbered in the given order. */
export async function replaceTransferLines(
  db: Queryable,
  transferId: string,
  lines: readonly NewTransferLine[],
): Promise<void> {
  await db.deleteFrom('stock_transfer_line').where('stock_transfer_id', '=', transferId).execute();
  if (lines.length === 0) return;
  await db
    .insertInto('stock_transfer_line')
    .values(
      lines.map((line, index) => ({
        stock_transfer_id: transferId,
        line_no: index + 1,
        lot_id: line.lotId,
        product_unit_id: line.productUnitId,
        quantity: line.quantity,
        base_quantity: line.baseQuantity,
      })),
    )
    .execute();
}

export async function markTransferPosted(
  db: Queryable,
  transferId: string,
  posted: { businessDate: string; userId: string | null },
): Promise<void> {
  await db
    .updateTable('stock_transfer')
    .set({ status: 'posted', posted_date: posted.businessDate, posted_by: posted.userId, posted_at: sql`now()` })
    .where('id', '=', transferId)
    .execute();
}

export async function markTransferCancelled(db: Queryable, transferId: string, reason: string): Promise<void> {
  await db
    .updateTable('stock_transfer')
    .set({ status: 'cancelled', cancel_reason: reason, cancelled_at: sql`now()` })
    .where('id', '=', transferId)
    .execute();
}

/** The branch's transfers, newest first, a page at a time, with the count of all. */
export async function findTransfers(
  db: Queryable,
  branchId: string,
  query: StockTransferQuery,
): Promise<{ transfers: StockTransferSummary[]; total: number }> {
  let base = db.selectFrom('stock_transfer as t').where('t.branch_id', '=', branchId);
  if (query.status !== 'all') base = base.where('t.status', '=', query.status);
  const { total } = await base.select(sql<number>`count(*)::int`.as('total')).executeTakeFirstOrThrow();
  const transfers = await base
    .innerJoin('location as f', 'f.id', 't.from_location_id')
    .innerJoin('location as d', 'd.id', 't.to_location_id')
    .select([
      't.id',
      't.number',
      sql<StockTransferStatus>`t.status`.as('status'),
      locationJson('f').as('from'),
      locationJson('d').as('to'),
      sql<number>`(SELECT count(*)::int FROM stock_transfer_line tl WHERE tl.stock_transfer_id = t.id)`.as('lines'),
      sql<string>`to_json(t.created_at)#>>'{}'`.as('createdAt'),
      sql<string | null>`t.posted_date::text`.as('postedDate'),
    ])
    .orderBy('t.created_at', 'desc')
    .orderBy('t.number', 'desc')
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .execute();
  return { transfers, total };
}
