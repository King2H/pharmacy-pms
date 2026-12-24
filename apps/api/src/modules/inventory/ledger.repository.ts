import type { ExpiryPrecision, LocationKind, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** Rows per INSERT: well under PostgreSQL's 65,535 parameters for every table here. */
const CHUNK = 1000;

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK) result.push(items.slice(start, start + CHUNK));
  return result;
}

export interface BatchKey {
  productId: string;
  batchNo: string;
  expiryDate: string;
}

export interface NewBatch extends BatchKey {
  expiryPrecision: ExpiryPrecision;
  mfgDate: string | null;
}

export const batchKey = (batch: BatchKey) => `${batch.productId}|${batch.batchNo}|${batch.expiryDate}`;

/**
 * The batches' ids, by `batchKey`. A batch the ledger already knows keeps its row (its first recorded dates and
 * status); a new one is created.
 */
export async function upsertBatches(
  db: Queryable,
  batches: readonly NewBatch[],
  userId: string | null,
): Promise<Map<string, string>> {
  const first = new Map<string, NewBatch>();
  for (const batch of batches) if (!first.has(batchKey(batch))) first.set(batchKey(batch), batch);
  const unique = [...first.values()];
  for (const part of chunks(unique)) {
    await db
      .insertInto('batch')
      .values(
        part.map((batch) => ({
          product_id: batch.productId,
          batch_no: batch.batchNo,
          expiry_date: batch.expiryDate,
          expiry_precision: batch.expiryPrecision,
          mfg_date: batch.mfgDate,
          created_by: userId,
        })),
      )
      .onConflict((oc) => oc.constraint('batch_identity').doNothing())
      .execute();
  }
  const ids = new Map<string, string>();
  for (const part of chunks(unique)) {
    const rows = await sql<{ id: string; productId: string; batchNo: string; expiryDate: string }>`
      SELECT b.id, b.product_id AS "productId", b.batch_no AS "batchNo", b.expiry_date AS "expiryDate"
      FROM batch b
      JOIN unnest(${part.map((b) => b.productId)}::uuid[], ${part.map((b) => b.batchNo)}::text[],
                  ${part.map((b) => b.expiryDate)}::date[]) AS k (product_id, batch_no, expiry_date)
        ON (b.product_id, b.batch_no, b.expiry_date) = (k.product_id, k.batch_no, k.expiry_date)`.execute(db);
    for (const row of rows.rows) ids.set(batchKey(row), row.id);
  }
  return ids;
}

/** Ids for new rows, made by the database (UUIDv7, in time order) before the rows are inserted. */
export async function newIds(db: Queryable, count: number): Promise<string[]> {
  if (count === 0) return [];
  const rows = await sql<{ id: string }>`SELECT uuidv7() AS id FROM generate_series(1, ${count}::int)`.execute(db);
  return rows.rows.map((row) => row.id);
}

export interface NewLot {
  id: string;
  batchId: string;
  branchId: string;
  /** Per base unit. */
  unitCost: string;
  source: StockLot['source'];
  docType: string;
  docId: string;
  /** A lot made by a batch correction (#167): the lot as first received, and when it was. */
  originLotId?: string;
  receivedAt?: string;
}

export async function insertLots(db: Queryable, lots: readonly NewLot[], userId: string | null): Promise<void> {
  for (const part of chunks(lots)) {
    await db
      .insertInto('lot')
      .values(
        part.map((lot) => ({
          id: lot.id,
          batch_id: lot.batchId,
          branch_id: lot.branchId,
          unit_cost: lot.unitCost,
          source: lot.source,
          doc_type: lot.docType,
          doc_id: lot.docId,
          ...(lot.originLotId ? { origin_lot_id: lot.originLotId } : {}),
          ...(lot.receivedAt ? { received_at: lot.receivedAt } : {}),
          created_by: userId,
        })),
      )
      .execute();
  }
}

export interface NewMovement {
  branchId: string;
  lotId: string;
  locationId: string;
  qtyDelta: number;
  movementType: string;
  unitCost: string;
  docType: string;
  docId: string;
  docLineId: string | null;
  businessDate: string;
}

/** Appends to the ledger; the balance trigger updates stock_balance in the same statement. */
export async function insertMovements(
  db: Queryable,
  movements: readonly NewMovement[],
  userId: string | null,
): Promise<void> {
  for (const part of chunks(movements)) {
    await db
      .insertInto('stock_movement')
      .values(
        part.map((m) => ({
          branch_id: m.branchId,
          lot_id: m.lotId,
          location_id: m.locationId,
          qty_delta: m.qtyDelta,
          movement_type: m.movementType,
          unit_cost: m.unitCost,
          doc_type: m.docType,
          doc_id: m.docId,
          doc_line_id: m.docLineId,
          business_date: m.businessDate,
          created_by: userId,
        })),
      )
      .execute();
  }
}

export interface LotBalance {
  lotId: string;
  batchNo: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  batchStatus: StockLot['batchStatus'];
  location: { id: string; nameEn: string; nameAm: string; kind: LocationKind };
  quantity: number;
  unitCost: string;
  source: StockLot['source'];
  receivedAt: string;
}

/** A product's lots with stock at a branch, first to expire first (FEFO), then oldest first. */
export async function findLotBalances(db: Queryable, branchId: string, productId: string): Promise<LotBalance[]> {
  const rows = await sql<LotBalance>`
    SELECT l.id AS "lotId", bt.batch_no AS "batchNo", bt.expiry_date AS "expiryDate",
           bt.expiry_precision AS "expiryPrecision", bt.status AS "batchStatus",
           jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind)
             AS location,
           sb.qty_on_hand AS quantity, l.unit_cost AS "unitCost", l.source,
           to_json(l.received_at)#>>'{}' AS "receivedAt"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch bt ON bt.id = l.batch_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE sb.branch_id = ${branchId} AND bt.product_id = ${productId} AND sb.qty_on_hand > 0
    ORDER BY bt.expiry_date, l.received_at, loc.name_en, l.id`.execute(db);
  return rows.rows;
}

/** Of these products, the ones the branch already holds stock of. */
export async function productsWithStock(
  db: Queryable,
  branchId: string,
  productIds: readonly string[],
): Promise<Set<string>> {
  if (productIds.length === 0) return new Set();
  const rows = await sql<{ productId: string }>`
    SELECT DISTINCT bt.product_id AS "productId"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch bt ON bt.id = l.batch_id
    WHERE sb.branch_id = ${branchId} AND sb.qty_on_hand > 0 AND bt.product_id = any(${[...productIds]}::uuid[])`.execute(
    db,
  );
  return new Set(rows.rows.map((row) => row.productId));
}

export interface LedgerDifference {
  lotId: string;
  locationId: string;
  /** The sum of the lot's movements at the location. */
  ledger: number;
  /** What stock_balance says. */
  balance: number;
}

/** Every lot and location where the balance is not the sum of the ledger; none, if the invariant holds. */
export async function findLedgerDifferences(db: Queryable): Promise<LedgerDifference[]> {
  const rows = await sql<{ lotId: string; locationId: string; ledger: string; balance: string }>`
    WITH ledger AS (
      SELECT lot_id, location_id, sum(qty_delta) AS qty FROM stock_movement GROUP BY lot_id, location_id
    )
    SELECT coalesce(l.lot_id, b.lot_id) AS "lotId", coalesce(l.location_id, b.location_id) AS "locationId",
           coalesce(l.qty, 0)::text AS ledger, coalesce(b.qty_on_hand, 0)::text AS balance
    FROM ledger l
    FULL JOIN stock_balance b ON b.lot_id = l.lot_id AND b.location_id = l.location_id
    WHERE coalesce(l.qty, 0) <> coalesce(b.qty_on_hand, 0)
    ORDER BY 1, 2`.execute(db);
  return rows.rows.map((row) => ({ ...row, ledger: Number(row.ledger), balance: Number(row.balance) }));
}

/**
 * The cost per base unit of each product's latest lot at the branch that came in at a cost (a receipt or opening
 * stock; bonus lots at no cost are left out): what a new receipt's cost is compared with. Lot ids are UUIDv7, so
 * the greatest is the newest.
 */
export async function findLastLotCosts(
  db: Queryable,
  branchId: string,
  productIds: readonly string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await sql<{ productId: string; unitCost: string }>`
    SELECT DISTINCT ON (b.product_id) b.product_id AS "productId", l.unit_cost::text AS "unitCost"
    FROM lot l
    JOIN batch b ON b.id = l.batch_id
    WHERE l.branch_id = ${branchId} AND b.product_id = any(${[...productIds]}::uuid[])
      AND l.source IN ('receipt', 'opening') AND l.unit_cost > 0
    ORDER BY b.product_id, l.id DESC`.execute(db);
  return new Map(rows.rows.map((row) => [row.productId, row.unitCost]));
}

export interface LatestCost {
  productId: string;
  /** Cost of one base unit of the newest received or opening lot, any branch. */
  baseUnitCost: string;
  /** The cost of the newest lot of an earlier document (receipt or opening stock); null if none. */
  previousBaseUnitCost: string | null;
  receivedAt: string;
}

/**
 * The latest cost of each product, over every branch (prices are the organization's, ADR-0014), and the cost
 * before it. Only lots that were bought (receipt, opening stock) at a cost count: bonus lots and finds do not.
 * `productIds` null: every product with a cost.
 */
export async function findLatestCosts(
  db: Queryable,
  productIds: readonly string[] | null,
): Promise<Map<string, LatestCost>> {
  if (productIds !== null && productIds.length === 0) return new Map();
  const only = productIds === null ? sql`true` : sql`b.product_id = any(${[...productIds]}::uuid[])`;
  const rows = await sql<LatestCost>`
    WITH costed AS (
      SELECT b.product_id, l.id, l.unit_cost, l.received_at, l.doc_id,
        first_value(l.doc_id) OVER (PARTITION BY b.product_id ORDER BY l.id DESC) AS latest_doc
      FROM lot l
      JOIN batch b ON b.id = l.batch_id
      WHERE l.source IN ('receipt', 'opening') AND l.unit_cost > 0 AND ${only}
    )
    SELECT product_id AS "productId",
      ((array_agg(unit_cost ORDER BY id DESC))[1])::text AS "baseUnitCost",
      ((array_agg(unit_cost ORDER BY id DESC) FILTER (WHERE doc_id <> latest_doc))[1])::text
        AS "previousBaseUnitCost",
      to_json(max(received_at))#>>'{}' AS "receivedAt"
    FROM costed
    GROUP BY product_id`.execute(db);
  return new Map(rows.rows.map((row) => [row.productId, row]));
}
