import { Money } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { findLatestCosts, type LatestCost } from '../inventory/index.js';

/**
 * Where pricing learns what a product costs (ADR-0014): the newest lot bought at a cost, received or opening stock,
 * at any branch, since prices are the organization's. Inventory owns the lots; pricing only reads them here.
 */
export async function latestBaseUnitCost(db: Queryable, productId: string): Promise<Money | null> {
  const cost = (await findLatestCosts(db, [productId])).get(productId);
  return cost ? Money.of(cost.baseUnitCost) : null;
}

/** The latest cost and the one before it, of these products or (null) of every product with a cost. */
export const latestCosts = (db: Queryable, productIds: readonly string[] | null): Promise<Map<string, LatestCost>> =>
  findLatestCosts(db, productIds);
