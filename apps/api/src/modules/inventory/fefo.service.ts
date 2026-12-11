import type { Queryable } from '../../db/tx.js';
import { AppError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { readSetting } from '../settings/index.js';
import { allocate, sellableLots, type Allocation } from './fefo.policy.js';
import { lockProductStock } from './fefo.repository.js';
import { findStockPositions } from './positions.repository.js';

export const FEFO_OVERRIDE = 'inventory.fefo_override';
const MIN_REASON = 3;

/** Who takes the stock: an override needs inventory.fefo_override (G5). */
export interface AllocationActor extends AuditActor {
  userId: string;
  permissions: readonly string[];
}

export interface AllocationLine {
  productId: string;
  /** Base units. */
  quantity: number;
  /** Another sellable lot than FEFO picks (the opened strip, the pack in hand), with why. */
  chosen?: { lotId: string; locationId: string; reason: string };
}

export interface AllocationRequest {
  branchId: string;
  /** The branch's business date: what has expired is judged against it. */
  today: string;
  /** The document the stock goes out on, for the override's audit entry. */
  docType: string;
  docId: string;
  lines: readonly AllocationLine[];
  /** The request field naming the chosen lot (`body.lines[i].<field>`), for error paths: `chosen` if left out. */
  chosenField?: string;
}

/**
 * Use case for other modules (the POS sale in M4), inside their transaction: which lots each line's quantity comes
 * from, by FEFO or from a chosen lot (FR-BAT-2, G5), never from a lot expiring within `expiry.sale_block_days`.
 * Allocations of the same products wait for each other until the caller commits, so two counters selling the last
 * strip cannot both have it. Lines of the same product draw on what the earlier ones left. Choosing the lot FEFO
 * picks anyway is no override: it needs neither the permission nor a reason. The caller posts the movements
 * (`postMovements`) at the allocations' costs. Errors name the line (`details.line`); a missing reason is reported
 * at `body.lines[i].chosen.reason` (or the caller's `chosenField`).
 */
export async function allocateStock(
  tx: Queryable,
  actor: AllocationActor,
  request: AllocationRequest,
): Promise<Allocation[][]> {
  return (await allocateStockLines(tx, actor, request)).map((line) => line.allocations);
}

/** A line's allocations, and whether its chosen lot overrode FEFO (G5): the document keeps the reason then. */
export interface AllocatedLine {
  allocations: Allocation[];
  overridden: boolean;
}

/** `allocateStock`, telling for each line whether it overrode FEFO. */
export async function allocateStockLines(
  tx: Queryable,
  actor: AllocationActor,
  request: AllocationRequest,
): Promise<AllocatedLine[]> {
  const productIds = request.lines.map((line) => line.productId);
  await lockProductStock(tx, request.branchId, productIds);
  const candidates = await findStockPositions(tx, request.branchId, productIds);
  const saleBlockDays = await readSetting(tx, 'expiry.sale_block_days', request.branchId);
  const results: AllocatedLine[] = [];
  for (const [index, line] of request.lines.entries()) {
    const lots = candidates.get(line.productId) ?? [];
    const result = allocate(lots, line.quantity, request.today, line.chosen, saleBlockDays);
    if (!result.ok) {
      if (result.problem === 'insufficient') {
        throw new AppError('INSUFFICIENT_STOCK', 'Not enough sellable stock of this product', {
          line: index,
          productId: line.productId,
          requested: line.quantity,
          available: result.available,
        });
      }
      throw new AppError('LOT_NOT_SELLABLE', 'The chosen lot cannot be sold', {
        line: index,
        lotId: line.chosen?.lotId,
        restriction: result.problem === 'chosen_lot_missing' ? 'no_stock' : result.restriction,
      });
    }
    for (const taken of result.allocations) {
      const lot = lots.find((c) => c.lotId === taken.lotId && c.locationId === taken.locationId);
      if (lot) lot.quantity -= taken.quantity;
    }
    if (result.overridden && line.chosen) {
      mayOverride(actor, line.chosen.reason, index, request.chosenField ?? 'chosen');
      await recordAuditEvent(tx, {
        actor,
        action: 'stock.fefo_override',
        entityId: line.chosen.lotId,
        data: {
          productId: line.productId,
          docType: request.docType,
          docId: request.docId,
          locationId: line.chosen.locationId,
          quantity: result.allocations[0]?.quantity,
          fefoLotId: result.fefoFirst.lotId,
          fefoLocationId: result.fefoFirst.locationId,
          reason: line.chosen.reason.trim(),
        },
      });
    }
    results.push({ allocations: result.allocations, overridden: result.overridden });
  }
  return results;
}

/** An override needs the permission and a reason; checked only once the choice is known to differ from FEFO. */
function mayOverride(actor: AllocationActor, reason: string, index: number, field: string): void {
  if (!actor.permissions.includes(FEFO_OVERRIDE)) {
    throw new AppError(
      'FORBIDDEN',
      'Choosing another lot than FEFO picks needs the inventory.fefo_override permission',
      {
        permission: FEFO_OVERRIDE,
        line: index,
      },
    );
  }
  if (reason.trim().length < MIN_REASON) {
    const message = 'Say why this lot is taken instead of the one FEFO picks';
    throw new ValidationError(message, {
      issues: [{ path: ['body', 'lines', index, field, 'reason'], message, code: 'custom' }],
    });
  }
}

/** What a sale could take of a product now: base units, and the expiry of the lot FEFO would take first. */
export interface SaleAvailability {
  sellable: number;
  nearestExpiry: string | null;
}

/**
 * For the counter (#88): what each product has to sell at the branch, by the same rule a sale allocates by
 * (`sellableLots`). Read without locks; the sale itself is what holds.
 */
export async function saleAvailability(
  db: Queryable,
  branchId: string,
  productIds: readonly string[],
  today: string,
): Promise<Map<string, SaleAvailability>> {
  const candidates = await findStockPositions(db, branchId, productIds);
  const saleBlockDays = await readSetting(db, 'expiry.sale_block_days', branchId);
  return new Map(
    productIds.map((productId) => {
      const lots = sellableLots(candidates.get(productId) ?? [], today, saleBlockDays);
      return [
        productId,
        {
          sellable: lots.reduce((sum, lot) => sum + lot.quantity, 0),
          nearestExpiry: lots[0]?.expiryDate ?? null,
        },
      ];
    }),
  );
}
