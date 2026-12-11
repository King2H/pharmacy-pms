import { businessDate, type StockValuationQuery, type StockValuationResponse } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { ValidationError } from '../../lib/errors.js';
import { findBranch } from '../organization/index.js';
import { groupValuation } from './valuation.policy.js';
import { findValuedLots } from './valuation.repository.js';

/**
 * Use case: what the branch's stock is worth at cost (#69, FR-INV-7), now or at the close of a past business date,
 * by lot, location, product or category.
 */
export async function stockValuation(
  db: Queryable,
  input: { branchId: string; query: StockValuationQuery; now?: Date },
): Promise<StockValuationResponse> {
  const branch = await findBranch(db, input.branchId);
  if (!branch) throw new Error(`The signed-in branch ${input.branchId} does not exist`);
  const today = businessDate(input.now ?? new Date(), branch.timeZone);
  const { asOf, groupBy, locationId, categoryId } = input.query;
  if (asOf !== undefined && asOf > today) {
    const message = 'Stock can be valued up to today, not at a future date';
    throw new ValidationError(message, { issues: [{ path: ['query', 'asOf'], message, code: 'custom' }] });
  }
  const lots = await findValuedLots(db, branch.id, { asOf: asOf ?? null, locationId, categoryId });
  return { asOf: asOf ?? today, groupBy, ...groupValuation(lots, groupBy) };
}
