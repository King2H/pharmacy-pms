import type { PriceEntry } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/**
 * Every price of a product's units, newest start first. The status is read against the database clock: the
 * current price of a unit is its latest uncancelled price that has started.
 */
export async function findPrices(db: Queryable, productId: string): Promise<PriceEntry[]> {
  const rows = await sql<PriceEntry>`
    SELECT p.id, p.product_unit_id AS "unitId", p.price::text AS price,
      to_json(p.effective_from)#>>'{}' AS "effectiveFrom",
      CASE
        WHEN p.cancelled_at IS NOT NULL THEN 'cancelled'
        WHEN p.effective_from > now() THEN 'scheduled'
        WHEN p.id = (SELECT c.id FROM product_price c
                     WHERE c.product_unit_id = p.product_unit_id AND c.cancelled_at IS NULL AND c.effective_from <= now()
                     ORDER BY c.effective_from DESC LIMIT 1) THEN 'current'
        ELSE 'past'
      END AS status,
      setter.full_name AS "setBy", to_json(p.created_at)#>>'{}' AS "setAt",
      canceller.full_name AS "cancelledBy", to_json(p.cancelled_at)#>>'{}' AS "cancelledAt"
    FROM product_price p
    JOIN product_unit u ON u.id = p.product_unit_id
    LEFT JOIN app_user setter ON setter.id = p.created_by
    LEFT JOIN app_user canceller ON canceller.id = p.cancelled_by
    WHERE u.product_id = ${productId}
    ORDER BY p.effective_from DESC, p.created_at DESC`.execute(db);
  return rows.rows;
}

export interface PricedUnit {
  id: string;
  factor: number;
  isSellable: boolean;
  isActive: boolean;
}

/** The unit, only if it belongs to the product, locked: one price change per unit at a time. */
export async function lockUnit(db: Queryable, productId: string, unitId: string): Promise<PricedUnit | undefined> {
  return db
    .selectFrom('product_unit')
    .select(['id', 'factor', 'is_sellable as isSellable', 'is_active as isActive'])
    .where('id', '=', unitId)
    .where('product_id', '=', productId)
    .forUpdate()
    .executeTakeFirst();
}

/** The product's category's maximum markup, if it has one. */
export async function categoryCapOf(db: Queryable, productId: string): Promise<string | null> {
  const row = await db
    .selectFrom('product as p')
    .innerJoin('category_markup_cap as c', 'c.category_id', 'p.category_id')
    .select(sql<string>`c.max_markup_percent::text`.as('cap'))
    .where('p.id', '=', productId)
    .executeTakeFirst();
  return row?.cap ?? null;
}

/**
 * A new price. `startDate` null: it starts now. A date: it starts at the beginning of that day in the time
 * zone (a later business date).
 */
export async function insertPrice(
  db: Queryable,
  input: { unitId: string; price: string; startDate: string | null; timeZone: string; userId: string | null },
): Promise<string> {
  const start =
    input.startDate === null
      ? sql<Date>`now()`
      : sql<Date>`(${input.startDate}::date)::timestamp AT TIME ZONE ${input.timeZone}`;
  const row = await db
    .insertInto('product_price')
    .values({
      product_unit_id: input.unitId,
      price: input.price,
      effective_from: start,
      created_by: input.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** The price of this product, locked, with whether it has started; undefined if there is no such price. */
export async function lockPrice(
  db: Queryable,
  productId: string,
  priceId: string,
): Promise<{ unitId: string; started: boolean; cancelled: boolean } | undefined> {
  return db
    .selectFrom('product_price as p')
    .innerJoin('product_unit as u', 'u.id', 'p.product_unit_id')
    .select([
      'p.product_unit_id as unitId',
      sql<boolean>`p.effective_from <= now()`.as('started'),
      sql<boolean>`p.cancelled_at IS NOT NULL`.as('cancelled'),
    ])
    .where('p.id', '=', priceId)
    .where('u.product_id', '=', productId)
    .forUpdate('p')
    .executeTakeFirst();
}

export async function cancelPrice(db: Queryable, priceId: string, userId: string | null): Promise<void> {
  await db
    .updateTable('product_price')
    .set({ cancelled_at: sql`now()`, cancelled_by: userId })
    .where('id', '=', priceId)
    .execute();
}

export interface CurrentUnitPrice {
  productId: string;
  unitId: string;
  factor: number;
  price: string;
}

/** The current selling price of each active sellable unit of the products (other modules compare costs with it). */
export async function findCurrentUnitPrices(db: Queryable, productIds: readonly string[]): Promise<CurrentUnitPrice[]> {
  if (productIds.length === 0) return [];
  const rows = await sql<CurrentUnitPrice>`
    SELECT u.product_id AS "productId", u.id AS "unitId", u.factor, c.price::text AS price
    FROM product_unit u
    JOIN LATERAL (
      SELECT p.price FROM product_price p
      WHERE p.product_unit_id = u.id AND p.cancelled_at IS NULL AND p.effective_from <= now()
      ORDER BY p.effective_from DESC LIMIT 1
    ) c ON true
    WHERE u.product_id = any(${[...productIds]}::uuid[]) AND u.is_active AND u.is_sellable
    ORDER BY u.product_id, u.factor`.execute(db);
  return rows.rows;
}
