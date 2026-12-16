import {
  businessDate,
  earliestChange,
  ruleOn,
  ruleStatus,
  type ProductTaxCategories,
  type ScheduleProductTaxCategoryRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findBranch } from '../organization/index.js';
import {
  deleteTaxCategoryChange,
  findTaxCategoryChanges,
  holdProductTaxCategory,
  insertTaxCategoryChange,
} from './taxCategories.repository.js';
import { productExists } from './units.repository.js';

/**
 * A product's tax category from a date (#129): a change starts tomorrow at the earliest, with a reason, and may be
 * withdrawn until it starts. A document applies the category in force on its business date.
 */
async function today(db: Queryable, branchId: string): Promise<string> {
  return businessDate(new Date(), (await findBranch(db, branchId))?.timeZone);
}

async function requireProduct(db: Queryable, productId: string): Promise<void> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { id: productId });
}

/** Use case: the category in force today and every change, the latest first. */
export async function getProductTaxCategories(
  db: Queryable,
  branchId: string,
  productId: string,
): Promise<ProductTaxCategories> {
  await requireProduct(db, productId);
  const [day, changes] = await Promise.all([today(db, branchId), findTaxCategoryChanges(db, productId)]);
  const current = ruleOn(changes, day);
  if (!current) throw new Error(`Product ${productId} has no tax category`);
  return {
    today: day,
    category: current.category,
    changes: changes.map((change) => ({ ...change, status: ruleStatus(change, changes, day) })),
  };
}

/** Use case: the category from a later day, with a reason; audited. */
export async function scheduleProductTaxCategory(
  db: Queryable,
  actor: AuditActor & { userId: string; branchId: string },
  productId: string,
  body: ScheduleProductTaxCategoryRequest,
): Promise<ProductTaxCategories> {
  await withTransaction(db, async (tx) => {
    await requireProduct(tx, productId);
    const day = await today(tx, actor.branchId);
    if (body.effectiveFrom < earliestChange(day)) {
      throw new AppError('TAX_CHANGE_DATE', 'A tax change starts after today', {
        field: ['body', 'effectiveFrom'],
        reason: 'past',
        earliest: earliestChange(day),
      });
    }
    await holdProductTaxCategory(tx, productId);
    if ((await findTaxCategoryChanges(tx, productId)).some((c) => c.effectiveFrom === body.effectiveFrom)) {
      throw new AppError('TAX_CHANGE_EXISTS', 'A change of this tax rule already starts that day', {
        field: ['body', 'effectiveFrom'],
        effectiveFrom: body.effectiveFrom,
      });
    }
    const id = await insertTaxCategoryChange(tx, { productId, ...body, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'product.tax_category_scheduled',
      entityId: productId,
      data: { changeId: id, ...body },
    });
  });
  return getProductTaxCategories(db, actor.branchId, productId);
}

/** Use case: a category change withdrawn before it starts; audited. */
export async function withdrawProductTaxCategory(
  db: Queryable,
  actor: AuditActor & { userId: string; branchId: string },
  productId: string,
  changeId: string,
): Promise<ProductTaxCategories> {
  await withTransaction(db, async (tx) => {
    await holdProductTaxCategory(tx, productId);
    const change = (await findTaxCategoryChanges(tx, productId)).find((c) => c.id === changeId);
    if (!change) throw new NotFoundError('No such tax category change', { id: changeId });
    if (change.effectiveFrom <= (await today(tx, actor.branchId))) {
      throw new AppError('TAX_CHANGE_STARTED', 'This tax change is already in force', {
        effectiveFrom: change.effectiveFrom,
      });
    }
    await deleteTaxCategoryChange(tx, changeId);
    await recordAuditEvent(tx, {
      actor,
      action: 'product.tax_category_withdrawn',
      entityId: productId,
      data: { change },
    });
  });
  return getProductTaxCategories(db, actor.branchId, productId);
}
