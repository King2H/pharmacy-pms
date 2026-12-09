import type { SetStockLevelRequest, StockLevelResponse } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import { productExists } from '../catalogue/units.repository.js';
import { findStockLevel, upsertStockLevel } from './stockLevels.repository.js';

async function assertProduct(db: Queryable, productId: string): Promise<void> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { productId });
}

/** Use case: a product's minimum stock and reorder level at a branch (FR-PRD-6), in base units. */
export async function getStockLevel(db: Queryable, productId: string, branchId: string): Promise<StockLevelResponse> {
  await assertProduct(db, productId);
  return { branchId, level: (await findStockLevel(db, productId, branchId)) ?? null };
}

/** Use case: set them at the signed-in branch. Low-stock alerts and reorder suggestions (FR-INV-6) read them. */
export async function setStockLevel(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  productId: string,
  input: SetStockLevelRequest,
): Promise<StockLevelResponse> {
  return withTransaction(db, async (tx) => {
    await assertProduct(tx, productId);
    const before = (await findStockLevel(tx, productId, branchId)) ?? null;
    const after = { minStock: input.minStock, reorderLevel: input.reorderLevel, reorderQty: input.reorderQty ?? null };
    await upsertStockLevel(tx, productId, branchId, after, actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_level.changed',
      entityId: productId,
      data: { branchId, before, after },
    });
    return { branchId, level: after };
  });
}
