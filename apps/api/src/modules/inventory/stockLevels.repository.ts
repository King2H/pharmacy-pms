import type { StockLevel } from '@pms/shared';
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
