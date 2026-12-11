import type { BatchStatus, ExpiryPrecision, LocationSummarySchema } from '@pms/shared';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { Queryable } from '../../db/tx.js';

export interface ExpiryStockRow {
  batchId: string;
  product: { id: string; internalCode: string; brandName: string };
  batchNo: string;
  expiryDate: string;
  expiryPrecision: ExpiryPrecision;
  batchStatus: BatchStatus;
  location: z.output<typeof LocationSummarySchema>;
  quantity: number;
  /** Worth at the lots' cost, 4 decimal places. */
  value: string;
  daysLeft: number;
}

/**
 * A branch's stock of each batch at each location, expiring between `from` and `to` (inclusive; `to` null: any
 * time after), first to expire first. `outsideQuarantine`: only what is not in Quarantine yet.
 */
export async function findExpiryStock(
  db: Queryable,
  branchId: string,
  range: { today: string; from: string | null; to: string | null; outsideQuarantine: boolean },
): Promise<ExpiryStockRow[]> {
  const rows = await sql<ExpiryStockRow>`
    SELECT b.id AS "batchId",
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      b.batch_no AS "batchNo", b.expiry_date::text AS "expiryDate", b.expiry_precision AS "expiryPrecision",
      b.status AS "batchStatus",
      jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
      sum(sb.qty_on_hand)::int AS quantity,
      sum(sb.qty_on_hand * l.unit_cost)::numeric(18, 4)::text AS value,
      (b.expiry_date - ${range.today}::date) AS "daysLeft"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE sb.branch_id = ${branchId} AND sb.qty_on_hand > 0
      AND (${range.from}::date IS NULL OR b.expiry_date >= ${range.from}::date)
      AND (${range.to}::date IS NULL OR b.expiry_date <= ${range.to}::date)
      AND (NOT ${range.outsideQuarantine} OR loc.kind <> 'quarantine')
    GROUP BY b.id, p.id, loc.id
    ORDER BY b.expiry_date, p.brand_name, b.batch_no, loc.kind, loc.name_en`.execute(db);
  return rows.rows;
}

/** Expired stock not yet in Quarantine, lot by lot, for the daily run to move. */
export async function findExpiredOutsideQuarantine(
  db: Queryable,
  branchId: string,
  today: string,
): Promise<{ lotId: string; locationId: string; quantity: number; unitCost: string }[]> {
  const rows = await sql<{ lotId: string; locationId: string; quantity: number; unitCost: string }>`
    SELECT sb.lot_id AS "lotId", sb.location_id AS "locationId", sb.qty_on_hand AS quantity,
      l.unit_cost::text AS "unitCost"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE sb.branch_id = ${branchId} AND sb.qty_on_hand > 0 AND b.expiry_date < ${today}::date
      AND loc.kind <> 'quarantine'
    ORDER BY sb.lot_id, sb.location_id`.execute(db);
  return rows.rows;
}

/**
 * Holds the branch's daily run until the transaction ends, so two starts at once never both run it. The business
 * date of its last run before `today`, and whether it already ran today.
 */
export async function lockExpiryRun(
  db: Queryable,
  branchId: string,
  today: string,
): Promise<{ ranToday: boolean; lastRun: string | null }> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.expiry'), hashtext(${branchId}))`.execute(db);
  const row = await sql<{ ranToday: boolean; lastRun: string | null }>`
    SELECT bool_or(business_date = ${today}::date) AS "ranToday",
      max(business_date) FILTER (WHERE business_date < ${today}::date)::text AS "lastRun"
    FROM expiry_quarantine WHERE branch_id = ${branchId}`.execute(db);
  return { ranToday: row.rows[0]?.ranToday ?? false, lastRun: row.rows[0]?.lastRun ?? null };
}

export async function insertExpiryRun(
  db: Queryable,
  run: {
    id: string;
    branchId: string;
    businessDate: string;
    number: string | null;
    lots: number;
    baseUnits: number;
    value: string;
  },
): Promise<void> {
  await db
    .insertInto('expiry_quarantine')
    .values({
      id: run.id,
      branch_id: run.branchId,
      business_date: run.businessDate,
      number: run.number,
      lots: run.lots,
      base_units: run.baseUnits,
      value: run.value,
    })
    .execute();
}
