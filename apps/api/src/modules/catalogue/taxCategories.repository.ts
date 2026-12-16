import { sql } from 'kysely';
import type { TaxCategory } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

export interface TaxCategoryRow {
  id: string;
  category: TaxCategory;
  effectiveFrom: string;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** A new product's category, in force from the first rules: no document is older than the product. */
export async function insertFirstTaxCategories(
  db: Queryable,
  products: readonly { productId: string; category: string }[],
  from: string,
  userId: string | null,
): Promise<void> {
  if (products.length === 0) return;
  await db
    .insertInto('product_tax_category')
    .values(
      products.map((p) => ({
        product_id: p.productId,
        category: p.category,
        effective_from: from,
        created_by: userId,
      })),
    )
    .execute();
}

export async function findTaxCategoryChanges(db: Queryable, productId: string): Promise<TaxCategoryRow[]> {
  return db
    .selectFrom('product_tax_category as c')
    .leftJoin('app_user as u', 'u.id', 'c.created_by')
    .select([
      'c.id',
      sql<TaxCategory>`c.category`.as('category'),
      'c.effective_from as effectiveFrom',
      'c.reason',
      'u.full_name as createdBy',
      sql<string>`to_json(c.created_at)#>>'{}'`.as('createdAt'),
    ])
    .where('c.product_id', '=', productId)
    .orderBy('c.effective_from', 'desc')
    .execute();
}

/** Changes of one product's category are made one at a time. */
export async function holdProductTaxCategory(db: Queryable, productId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.product_tax_category'), hashtext(${productId}))`.execute(db);
}

export async function insertTaxCategoryChange(
  db: Queryable,
  change: { productId: string; category: TaxCategory; effectiveFrom: string; reason: string; userId: string },
): Promise<string> {
  const row = await db
    .insertInto('product_tax_category')
    .values({
      product_id: change.productId,
      category: change.category,
      effective_from: change.effectiveFrom,
      reason: change.reason,
      created_by: change.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function deleteTaxCategoryChange(db: Queryable, id: string): Promise<void> {
  await db.deleteFrom('product_tax_category').where('id', '=', id).execute();
}
