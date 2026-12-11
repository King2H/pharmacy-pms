import type { LocationKind, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import type { StockPosition } from './stock.policy.js';

/**
 * The one read of what a branch holds (#83): every lot of these products with stock at the branch, wherever it is,
 * from the ledger balances. The stock policy decides what counts (sellable, usable, held back); nothing else
 * re-states those rules in SQL.
 */
export async function findStockPositions(
  db: Queryable,
  branchId: string,
  productIds: readonly string[],
): Promise<Map<string, StockPosition[]>> {
  const byProduct = new Map<string, StockPosition[]>(productIds.map((id) => [id, []]));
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
