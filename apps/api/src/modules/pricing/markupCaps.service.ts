import type { MarkupCap, MarkupCapListResponse, SetMarkupCapRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import { readSetting } from '../settings/settings.service.js';
import { deleteCap, findCap, findCaps, upsertCap } from './markupCaps.repository.js';

/** Use case: every product category with its maximum markup (R11), and whether a price above it warns or is refused. */
export async function listCaps(db: Queryable): Promise<MarkupCapListResponse> {
  return { mode: await readSetting(db, 'pricing.markup_cap_mode', null), caps: await findCaps(db) };
}

/** Use case: set or remove a category's maximum markup. Prices already set are not changed. */
export async function setCap(
  db: Queryable,
  actor: AuditActor,
  categoryId: string,
  input: SetMarkupCapRequest,
): Promise<MarkupCap> {
  return withTransaction(db, async (tx) => {
    const before = await findCap(tx, categoryId);
    if (!before) throw new NotFoundError('No such product category', { categoryId });
    if (input.maxMarkupPercent === null) await deleteCap(tx, categoryId);
    else await upsertCap(tx, categoryId, input.maxMarkupPercent, actor.userId);
    const after = (await findCap(tx, categoryId)) as MarkupCap;
    await recordAuditEvent(tx, {
      actor,
      action: 'markup_cap.changed',
      entityId: categoryId,
      data: { category: after.code, before: before.maxMarkupPercent, after: after.maxMarkupPercent },
    });
    return after;
  });
}
