import type { Money } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

/**
 * Where pricing learns what a product costs: the latest unit cost of one base unit, received into any lot.
 *
 * Lots are created by goods receipts (M2). Until then no cost is known, and a markup cap is reported as not
 * yet checked rather than guessed. When receiving lands, this reads the newest lot's `unit_cost`; nothing else
 * in pricing changes.
 */
export async function latestBaseUnitCost(_db: Queryable, _productId: string): Promise<Money | null> {
  return null;
}
