import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export interface ReviewUnit {
  unitId: string;
  nameEn: string;
  nameAm: string | null;
  factor: number;
  price: string | null;
}

export interface ReviewProduct {
  productId: string;
  internalCode: string;
  brandName: string;
  capPercent: string | null;
  /** When a price of the product was last set or kept after a review; null if never. */
  decidedAt: string | null;
  /** Active sellable units, smallest first, with their current price. */
  units: ReviewUnit[];
}

/** Active products with what a price review needs: their sellable units' prices, cap and last decision. */
export async function findReviewProducts(db: Queryable, productIds: readonly string[]): Promise<ReviewProduct[]> {
  if (productIds.length === 0) return [];
  const rows = await sql<ReviewProduct>`
    SELECT p.id AS "productId", p.internal_code AS "internalCode", p.brand_name AS "brandName",
      cap.max_markup_percent::text AS "capPercent",
      to_json(GREATEST(
        (SELECT max(pp.created_at) FROM product_price pp JOIN product_unit pu ON pu.id = pp.product_unit_id
         WHERE pu.product_id = p.id),
        (SELECT max(r.reviewed_at) FROM price_review r WHERE r.product_id = p.id)
      ))#>>'{}' AS "decidedAt",
      coalesce((
        SELECT jsonb_agg(jsonb_build_object('unitId', u.id, 'nameEn', u.name_en, 'nameAm', u.name_am,
          'factor', u.factor, 'price', current_price.price::text) ORDER BY u.factor)
        FROM product_unit u
        LEFT JOIN LATERAL (
          SELECT c.price FROM product_price c
          WHERE c.product_unit_id = u.id AND c.cancelled_at IS NULL AND c.effective_from <= now()
          ORDER BY c.effective_from DESC LIMIT 1
        ) current_price ON true
        WHERE u.product_id = p.id AND u.is_active AND u.is_sellable
      ), '[]'::jsonb) AS units
    FROM product p
    LEFT JOIN category_markup_cap cap ON cap.category_id = p.category_id
    WHERE p.id = any(${[...productIds]}::uuid[]) AND p.is_active`.execute(db);
  return rows.rows;
}

/** Records that the product's prices were kept against this cost. */
export async function insertPriceReview(
  db: Queryable,
  input: { productId: string; baseUnitCost: string; userId: string | null },
): Promise<void> {
  await db
    .insertInto('price_review')
    .values({ product_id: input.productId, base_unit_cost: input.baseUnitCost, reviewed_by: input.userId })
    .execute();
}
