import type { LocationKind, QuarantineLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** A lot in Quarantine, with what brought it in; costs and the reason are the service's to add. */
export type QuarantineStockRow = Omit<QuarantineLot, 'reason' | 'unitCost' | 'receivedFrom'> & {
  unitCost: string;
  docType: string;
  docId: string;
};

/** What the branch holds at its Quarantine locations, first to expire first. */
export async function findQuarantineStock(db: Queryable, branchId: string): Promise<QuarantineStockRow[]> {
  const rows = await sql<QuarantineStockRow>`
    SELECT l.id AS "lotId",
      jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      b.id AS "batchId", b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate",
      b.expiry_precision AS "expiryPrecision", b.status AS "batchStatus", sb.qty_on_hand AS quantity,
      l.unit_cost::text AS "unitCost", l.source, l.doc_type AS "docType", l.doc_id AS "docId"
    FROM stock_balance sb
    JOIN location loc ON loc.id = sb.location_id AND loc.kind = 'quarantine'
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    WHERE sb.branch_id = ${branchId} AND sb.qty_on_hand > 0
    ORDER BY b.expiry_date, p.brand_name, b.batch_no, loc.name_en, l.received_at`.execute(db);
  return rows.rows;
}

export interface QuarantineLotFacts {
  lotId: string;
  locationId: string;
  location: { kind: LocationKind; isActive: boolean };
  unitCost: string;
  /** Base units of the lot at the location. */
  available: number;
}

export const lotAtKey = (lotId: string, locationId: string) => `${lotId}|${locationId}`;

/** The branch's lots among these, at locations of the branch, with what each holds there (others are left out). */
export async function findQuarantineLotFacts(
  db: Queryable,
  branchId: string,
  pairs: readonly { lotId: string; locationId: string }[],
): Promise<Map<string, QuarantineLotFacts>> {
  if (pairs.length === 0) return new Map();
  const rows = await sql<QuarantineLotFacts>`
    SELECT l.id AS "lotId", loc.id AS "locationId",
      jsonb_build_object('kind', loc.kind, 'isActive', loc.is_active) AS location,
      l.unit_cost::text AS "unitCost",
      coalesce(sb.qty_on_hand, 0) AS available
    FROM unnest(${pairs.map((pair) => pair.lotId)}::uuid[], ${pairs.map((pair) => pair.locationId)}::uuid[])
      AS p(lot_id, location_id)
    JOIN lot l ON l.id = p.lot_id AND l.branch_id = ${branchId}
    JOIN location loc ON loc.id = p.location_id AND loc.branch_id = ${branchId}
    LEFT JOIN stock_balance sb ON sb.lot_id = l.id AND sb.location_id = loc.id`.execute(db);
  return new Map(rows.rows.map((row) => [lotAtKey(row.lotId, row.locationId), row]));
}
