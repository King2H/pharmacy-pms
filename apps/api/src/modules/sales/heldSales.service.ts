import type { HeldSale, HeldSaleList, HeldSaleQuery, HoldSaleRequest, StaleHeldSalesRemoved } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { saleUnitsByIds } from '../catalogue/index.js';
import { readSetting } from '../settings/index.js';
import {
  countStaleHeldSales,
  deleteHeldSale,
  deleteStaleHeldSales,
  findHeldSale,
  findHeldSales,
  insertHeldSale,
} from './heldSales.repository.js';

/**
 * Held sales (#91, FR-POS-5): a sale being rung up, parked to be recalled at the same branch by anyone who may sell.
 * A held sale is a draft: no number, no stock reserved, no price fixed. Holding and recalling are not audited, as
 * nothing is recorded; removing one without recalling it is, since someone's work goes.
 */

const staleAfter = (db: Queryable, branchId: string) => readSetting(db, 'pos.held_sale_days', branchId);

/** Use case: hold the sale on the counter. Its units must exist; whether they still sell is checked on completion. */
export async function holdSale(
  db: Queryable,
  userId: string,
  branchId: string,
  input: HoldSaleRequest,
): Promise<HeldSale> {
  return withTransaction(db, async (tx) => {
    const found = new Set(
      (
        await saleUnitsByIds(
          tx,
          input.lines.map((line) => line.unitId),
        )
      ).map((u) => u.unitId),
    );
    input.lines.forEach((line, index) => {
      if (!found.has(line.unitId)) throw new NotFoundError('No such unit', { line: index, unitId: line.unitId });
    });
    const id = await insertHeldSale(tx, branchId, userId, input);
    return (await findHeldSale(tx, branchId, id, await staleAfter(tx, branchId))) as HeldSale;
  });
}

/** Use case: the branch's held sales, newest first, and how many are stale whatever the search. */
export async function listHeldSales(db: Queryable, branchId: string, query: HeldSaleQuery): Promise<HeldSaleList> {
  const staleAfterDays = await staleAfter(db, branchId);
  const [found, stale] = await Promise.all([
    findHeldSales(db, branchId, query, staleAfterDays),
    countStaleHeldSales(db, branchId, staleAfterDays),
  ]);
  return { ...found, stale, staleAfterDays };
}

/**
 * Use case: recall a held sale. It is removed as it is returned, so two counters cannot both recall it: the second
 * finds nothing.
 */
export async function recallHeldSale(db: Queryable, branchId: string, id: string): Promise<HeldSale> {
  return withTransaction(db, async (tx) => {
    const held = await findHeldSale(tx, branchId, id, await staleAfter(tx, branchId));
    if (!held || !(await deleteHeldSale(tx, branchId, id))) throw new NotFoundError('No such held sale', { id });
    return held;
  });
}

const audited = (held: Pick<HeldSale, 'note' | 'heldAt'>, stale: boolean) => ({
  note: held.note,
  heldAt: held.heldAt,
  stale,
});

/** Use case: remove a held sale without recalling it. */
export async function discardHeldSale(db: Queryable, actor: AuditActor, branchId: string, id: string): Promise<void> {
  await withTransaction(db, async (tx) => {
    const held = await findHeldSale(tx, branchId, id, await staleAfter(tx, branchId));
    if (!held || !(await deleteHeldSale(tx, branchId, id))) throw new NotFoundError('No such held sale', { id });
    await recordAuditEvent(tx, {
      actor,
      action: 'sale.held_discarded',
      entityId: id,
      data: { ...audited(held, held.stale), heldBy: held.heldBy.name, lines: held.lines.length },
    });
  });
}

/** Use case: the housekeeping: remove the branch's held sales older than `pos.held_sale_days`. */
export async function removeStaleHeldSales(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
): Promise<StaleHeldSalesRemoved> {
  return withTransaction(db, async (tx) => {
    const removed = await deleteStaleHeldSales(tx, branchId, await staleAfter(tx, branchId));
    for (const held of removed) {
      await recordAuditEvent(tx, {
        actor,
        action: 'sale.held_discarded',
        entityId: held.id,
        data: audited(held, true),
      });
    }
    return { removed: removed.length };
  });
}
