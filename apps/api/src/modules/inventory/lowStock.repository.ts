import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/**
 * Serializes the day's low-stock check at a branch; whether it already ran today, and which products were low at
 * the last check before today.
 */
export async function lockLowStockCheck(
  db: Queryable,
  branchId: string,
  today: string,
): Promise<{ ranToday: boolean; lastLow: string[] }> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.low_stock'), hashtext(${branchId}))`.execute(db);
  const rows = await db
    .selectFrom('low_stock_check')
    .select(['business_date', 'product_ids'])
    .where('branch_id', '=', branchId)
    .where('business_date', '<=', today)
    .orderBy('business_date', 'desc')
    .limit(1)
    .execute();
  const last = rows[0];
  if (!last) return { ranToday: false, lastLow: [] };
  return { ranToday: last.business_date === today, lastLow: last.product_ids };
}

export async function insertLowStockCheck(
  db: Queryable,
  check: { branchId: string; businessDate: string; productIds: readonly string[] },
): Promise<void> {
  await db
    .insertInto('low_stock_check')
    .values({ branch_id: check.branchId, business_date: check.businessDate, product_ids: [...check.productIds] })
    .execute();
}
