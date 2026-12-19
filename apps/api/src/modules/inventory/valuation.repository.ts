import type { ExpiryPrecision, LocationKind, LOT_SOURCES } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import type { ValuedLot } from './valuation.policy.js';

export interface ValuationFilter {
  /** At the close of this business date, from the ledger; null: now, from the balances. */
  asOf: string | null;
  locationId?: string;
  categoryId?: string;
}

interface Row {
  lotId: string;
  batchId: string;
  batchNo: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  source: (typeof LOT_SOURCES)[number];
  unitCost: string;
  productId: string;
  internalCode: string;
  brandName: string;
  categoryId: string;
  categoryCode: string;
  categoryEn: string;
  categoryAm: string;
  locationId: string;
  locationEn: string;
  locationAm: string;
  locationKind: LocationKind;
  quantity: number;
}

/**
 * The branch's lots with stock (every branch's for null), by location. Now: the balances the ledger's trigger keeps. At a past date: the sum
 * of the movements of that business date and before, which is the same figure for today (reconciliation).
 */
export async function findValuedLots(
  db: Queryable,
  branchId: string | null,
  filter: ValuationFilter,
): Promise<ValuedLot[]> {
  const held =
    filter.asOf === null
      ? sql`SELECT lot_id, location_id, qty_on_hand AS qty FROM stock_balance
            WHERE (${branchId}::uuid IS NULL OR branch_id = ${branchId}::uuid) AND qty_on_hand > 0`
      : sql`SELECT lot_id, location_id, sum(qty_delta) AS qty FROM stock_movement
            WHERE (${branchId}::uuid IS NULL OR branch_id = ${branchId}::uuid) AND business_date <= ${filter.asOf}::date
            GROUP BY lot_id, location_id HAVING sum(qty_delta) > 0`;
  const rows = await sql<Row>`
    WITH held AS (${held})
    SELECT l.id AS "lotId", b.id AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
           b.expiry_precision AS "expiryPrecision", l.source, l.unit_cost::text AS "unitCost",
           p.id AS "productId", p.internal_code AS "internalCode", p.brand_name AS "brandName",
           c.id AS "categoryId", c.code AS "categoryCode", c.name_en AS "categoryEn", c.name_am AS "categoryAm",
           loc.id AS "locationId", loc.name_en AS "locationEn", loc.name_am AS "locationAm", loc.kind AS "locationKind",
           h.qty::int AS quantity
    FROM held h
    JOIN lot l ON l.id = h.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN product_category c ON c.id = p.category_id
    JOIN location loc ON loc.id = h.location_id
    WHERE (${filter.locationId ?? null}::uuid IS NULL OR h.location_id = ${filter.locationId ?? null}::uuid)
      AND (${filter.categoryId ?? null}::uuid IS NULL OR p.category_id = ${filter.categoryId ?? null}::uuid)
    ORDER BY p.brand_name, b.expiry_date, l.id, loc.name_en`.execute(db);
  return rows.rows.map((r) => ({
    product: { id: r.productId, internalCode: r.internalCode, brandName: r.brandName },
    category: { id: r.categoryId, code: r.categoryCode, nameEn: r.categoryEn, nameAm: r.categoryAm },
    location: { id: r.locationId, nameEn: r.locationEn, nameAm: r.locationAm, kind: r.locationKind },
    lot: {
      id: r.lotId,
      batchId: r.batchId,
      batchNo: r.batchNo,
      expiryDate: r.expiryDate,
      expiryPrecision: r.expiryPrecision,
      source: r.source,
      unitCost: r.unitCost,
    },
    quantity: r.quantity,
  }));
}
