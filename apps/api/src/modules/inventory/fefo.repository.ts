import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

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
