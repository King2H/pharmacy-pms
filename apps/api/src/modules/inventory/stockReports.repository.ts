import type { ExpiryPrecision, LocationKind } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** One product's movements: its lot, location and branch (null: every branch) narrow them. */
export interface MovementFilter {
  productId: string;
  lotId: string | null;
  locationId: string | null;
  branchId: string | null;
  from: string;
  to: string;
}

export interface ProductRef {
  id: string;
  internalCode: string;
  brandName: string;
}

export interface LotRef {
  id: string;
  batchNo: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  productId: string;
}

export interface LocationRef {
  id: string;
  nameEn: string;
  nameAm: string;
  kind: LocationKind;
  branchId: string;
}

export interface MovementRow {
  id: string;
  businessDate: string;
  at: string;
  movementType: string;
  docType: string;
  docId: string;
  branchCode: string;
  location: { id: string; nameEn: string; nameAm: string; kind: LocationKind };
  lot: { id: string; batchNo: string; expiryDate: string; expiryPrecision: ExpiryPrecision };
  quantity: number;
  unitCost: string;
}

export async function findProductRef(db: Queryable, id: string): Promise<ProductRef | undefined> {
  return db
    .selectFrom('product')
    .select(['id', 'internal_code as internalCode', 'brand_name as brandName'])
    .where('id', '=', id)
    .executeTakeFirst();
}

export async function findLotRef(db: Queryable, id: string): Promise<LotRef | undefined> {
  const rows = await sql<LotRef>`
    SELECT l.id, b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.expiry_precision AS "expiryPrecision",
           b.product_id AS "productId"
    FROM lot l JOIN batch b ON b.id = l.batch_id
    WHERE l.id = ${id}`.execute(db);
  return rows.rows[0];
}

export async function findLocationRef(db: Queryable, id: string): Promise<LocationRef | undefined> {
  return db
    .selectFrom('location')
    .select(['id', 'name_en as nameEn', 'name_am as nameAm', 'kind', 'branch_id as branchId'])
    .where('id', '=', id)
    .executeTakeFirst() as Promise<LocationRef | undefined>;
}

const movementsOf = (f: MovementFilter, joins = sql``) => sql`
  stock_movement m
  JOIN lot l ON l.id = m.lot_id
  JOIN batch b ON b.id = l.batch_id
  ${joins}
  WHERE b.product_id = ${f.productId}
    AND (${f.lotId}::uuid IS NULL OR m.lot_id = ${f.lotId}::uuid)
    AND (${f.locationId}::uuid IS NULL OR m.location_id = ${f.locationId}::uuid)
    AND (${f.branchId}::uuid IS NULL OR m.branch_id = ${f.branchId}::uuid)`;

/** The balance before the period and what came in and went out during it, over every movement. */
export async function findMovementTotals(
  db: Queryable,
  f: MovementFilter,
): Promise<{ opening: number; totalIn: number; totalOut: number }> {
  const rows = await sql<{ opening: number; totalIn: number; totalOut: number }>`
    SELECT coalesce(sum(m.qty_delta) FILTER (WHERE m.business_date < ${f.from}::date), 0)::int AS opening,
           coalesce(sum(m.qty_delta) FILTER (WHERE m.business_date >= ${f.from}::date AND m.qty_delta > 0), 0)::int
             AS "totalIn",
           coalesce(-sum(m.qty_delta) FILTER (WHERE m.business_date >= ${f.from}::date AND m.qty_delta < 0), 0)::int
             AS "totalOut"
    FROM ${movementsOf(f)} AND m.business_date <= ${f.to}::date`.execute(db);
  return rows.rows[0] as { opening: number; totalIn: number; totalOut: number };
}

/** The period's movements in the order they were posted, at most `limit`. */
export async function findMovements(db: Queryable, f: MovementFilter, limit: number): Promise<MovementRow[]> {
  const rows = await sql<MovementRow>`
    SELECT m.id, m.business_date::text AS "businessDate", to_json(m.created_at)#>>'{}' AS at,
           m.movement_type AS "movementType", m.doc_type AS "docType", m.doc_id AS "docId", br.code AS "branchCode",
           json_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
           json_build_object('id', l.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date::text,
                             'expiryPrecision', b.expiry_precision) AS lot,
           m.qty_delta AS quantity, m.unit_cost::text AS "unitCost"
    FROM ${movementsOf(f, sql`JOIN branch br ON br.id = m.branch_id JOIN location loc ON loc.id = m.location_id`)}
      AND m.business_date BETWEEN ${f.from}::date AND ${f.to}::date
    ORDER BY m.business_date, m.created_at, m.id
    LIMIT ${limit}`.execute(db);
  return rows.rows;
}

export interface ProductSales {
  productId: string;
  /** Base units sold in the period, less voids and returns. */
  sold: number;
  /** The last sale up to the end of the period that was not voided. */
  lastSaleDate: string | null;
  /** When stock of the product first came in, up to the end of the period. */
  firstInDate: string | null;
}

/** For these products: what sold in the period, the last sale and the first stock in, from the ledger. */
export async function findProductSales(
  db: Queryable,
  productIds: readonly string[],
  scope: { branchId: string | null; from: string; to: string },
): Promise<ProductSales[]> {
  if (productIds.length === 0) return [];
  const rows = await sql<ProductSales>`
    SELECT b.product_id AS "productId",
           coalesce(-sum(m.qty_delta) FILTER (
             WHERE m.movement_type IN ('sale', 'void', 'sale_return') AND m.business_date >= ${scope.from}::date
           ), 0)::int AS sold,
           max(m.business_date) FILTER (
             WHERE m.movement_type = 'sale' AND NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = m.doc_id)
           )::text AS "lastSaleDate",
           min(m.business_date) FILTER (WHERE m.qty_delta > 0)::text AS "firstInDate"
    FROM stock_movement m
    JOIN lot l ON l.id = m.lot_id
    JOIN batch b ON b.id = l.batch_id
    WHERE b.product_id = any(${[...productIds]}::uuid[])
      AND (${scope.branchId}::uuid IS NULL OR m.branch_id = ${scope.branchId}::uuid)
      AND m.business_date <= ${scope.to}::date
    GROUP BY b.product_id`.execute(db);
  return rows.rows;
}
