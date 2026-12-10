import type { StockLevel } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export async function findStockLevel(
  db: Queryable,
  productId: string,
  branchId: string,
): Promise<StockLevel | undefined> {
  return db
    .selectFrom('stock_level')
    .select(['min_stock as minStock', 'reorder_level as reorderLevel', 'reorder_qty as reorderQty'])
    .where('product_id', '=', productId)
    .where('branch_id', '=', branchId)
    .executeTakeFirst();
}

export async function upsertStockLevel(
  db: Queryable,
  productId: string,
  branchId: string,
  level: StockLevel,
  userId: string | null,
): Promise<void> {
  const values = {
    min_stock: level.minStock,
    reorder_level: level.reorderLevel,
    reorder_qty: level.reorderQty,
    updated_by: userId,
  };
  await db
    .insertInto('stock_level')
    .values({ product_id: productId, branch_id: branchId, ...values })
    .onConflict((oc) => oc.columns(['product_id', 'branch_id']).doUpdateSet(values))
    .execute();
}

export interface ReorderCandidate {
  productId: string;
  /** Usable base units: not quarantined, not blocked or recalled, not expired. */
  onHand: number;
  reorderLevel: number;
  reorderQty: number | null;
}

/** Products of the branch with a reorder level above zero whose usable stock is at or below it. */
export async function findReorderCandidates(
  db: Queryable,
  branchId: string,
  today: string,
): Promise<ReorderCandidate[]> {
  const rows = await sql<{ productId: string; onHand: string; reorderLevel: number; reorderQty: number | null }>`
    SELECT sl.product_id AS "productId", coalesce(stock.qty, 0)::text AS "onHand",
           sl.reorder_level AS "reorderLevel", sl.reorder_qty AS "reorderQty"
    FROM stock_level sl
    LEFT JOIN LATERAL (
      SELECT sum(sb.qty_on_hand) AS qty
      FROM stock_balance sb
      JOIN lot l ON l.id = sb.lot_id
      JOIN batch bt ON bt.id = l.batch_id
      JOIN location loc ON loc.id = sb.location_id
      WHERE sb.branch_id = sl.branch_id AND bt.product_id = sl.product_id
        AND loc.kind <> 'quarantine' AND bt.status = 'ok' AND bt.expiry_date >= ${today}::date
    ) stock ON true
    WHERE sl.branch_id = ${branchId} AND sl.reorder_level > 0 AND coalesce(stock.qty, 0) <= sl.reorder_level
    ORDER BY sl.product_id`.execute(db);
  return rows.rows.map((row) => ({ ...row, onHand: Number(row.onHand) }));
}
