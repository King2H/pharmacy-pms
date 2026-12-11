import type { LocationKind, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import type { CandidateLot } from './fefo.policy.js';

/**
 * Serializes allocations of these products at the branch until the transaction ends, in a fixed order so that two
 * sales of the same products cannot deadlock. The API's role cannot lock ledger rows (it may not update them), so
 * this is an advisory lock; the balance's CHECK still refuses any movement that would go below zero.
 */
export async function lockProductStock(db: Queryable, branchId: string, productIds: readonly string[]): Promise<void> {
  for (const productId of [...new Set(productIds)].sort()) {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`pms.stock:${branchId}`}), hashtext(${productId}))`.execute(db);
  }
}

/** Every lot of these products with stock at the branch, wherever it is: the policy decides what may be taken. */
export async function findCandidateLots(
  db: Queryable,
  branchId: string,
  productIds: readonly string[],
): Promise<Map<string, CandidateLot[]>> {
  const byProduct = new Map<string, CandidateLot[]>(productIds.map((id) => [id, []]));
  if (productIds.length === 0) return byProduct;
  const rows = await sql<{
    productId: string;
    lotId: string;
    locationId: string;
    kind: LocationKind;
    expiryDate: string;
    batchStatus: StockLot['batchStatus'];
    receivedAt: string;
    quantity: number;
    unitCost: string;
  }>`
    SELECT bt.product_id AS "productId", l.id AS "lotId", sb.location_id AS "locationId", loc.kind,
           bt.expiry_date::text AS "expiryDate", bt.status AS "batchStatus",
           to_json(l.received_at)#>>'{}' AS "receivedAt", sb.qty_on_hand AS quantity, l.unit_cost::text AS "unitCost"
    FROM stock_balance sb
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch bt ON bt.id = l.batch_id
    JOIN location loc ON loc.id = sb.location_id
    WHERE sb.branch_id = ${branchId} AND bt.product_id = any(${[...productIds]}::uuid[]) AND sb.qty_on_hand > 0
      AND loc.is_active`.execute(db);
  for (const { productId, kind, ...lot } of rows.rows) {
    byProduct.get(productId)?.push({ ...lot, location: { kind } });
  }
  return byProduct;
}
