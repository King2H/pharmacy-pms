import {
  Money,
  businessDate,
  checkMarkup,
  type ProductPricesResponse,
  type SetPriceRequest,
  type SetPriceResponse,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import { productExists } from '../catalogue/units.repository.js';
import { findBranch } from '../organization/organization.repository.js';
import { readSetting } from '../settings/settings.service.js';
import { latestBaseUnitCost } from './costs.js';
import { cancelPrice, categoryCapOf, findPrices, insertPrice, lockPrice, lockUnit } from './prices.repository.js';

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

/** Use case: every price of a product's units, and its category's markup cap. */
export async function listPrices(db: Queryable, productId: string): Promise<ProductPricesResponse> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { productId });
  return { prices: await findPrices(db, productId), markupCapPercent: await categoryCapOf(db, productId) };
}

/**
 * Use case: a new selling price for a sellable unit, at once or from a later business date. Prices are never
 * backdated or overwritten: the old price stays in the history. A price above the category's markup cap is
 * refused or saved with a warning, as the setting `pricing.markup_cap_mode` says.
 */
export async function setPrice(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  productId: string,
  unitId: string,
  input: SetPriceRequest,
): Promise<SetPriceResponse> {
  return withTransaction(db, async (tx) => {
    const unit = await lockUnit(tx, productId, unitId);
    if (!unit) throw new NotFoundError('No such unit of this product', { productId, unitId });
    if (!unit.isSellable || !unit.isActive) {
      throw new AppError('UNIT_NOT_SELLABLE', 'Only an active, sellable unit has a selling price', { unitId });
    }
    const branch = await findBranch(tx, branchId);
    if (!branch) throw new NotFoundError('No such branch', { branchId });
    const today = businessDate(new Date(), branch.timeZone);
    const date = input.effectiveFrom ?? null;
    if (date !== null && date < today) {
      throw new ValidationError('The request is not valid', {
        issues: [{ path: ['body', 'effectiveFrom'], message: 'A price cannot start in the past', code: 'custom' }],
      });
    }

    const price = Money.of(input.price);
    const markup = checkMarkup({
      price,
      factor: unit.factor,
      baseUnitCost: await latestBaseUnitCost(tx, productId),
      capPercent: await categoryCapOf(tx, productId),
    });
    if (markup.status === 'above_cap' && (await readSetting(tx, 'pricing.markup_cap_mode', null)) === 'block') {
      throw new AppError('MARKUP_ABOVE_CAP', 'The price is above the maximum markup of its category', {
        maxPrice: markup.maxPrice,
        capPercent: markup.capPercent,
      });
    }

    let priceId: string;
    try {
      priceId = await insertPrice(tx, {
        unitId,
        price: price.toFixed(2),
        startDate: date === null || date === today ? null : date,
        timeZone: branch.timeZone,
        userId: actor.userId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('ALREADY_EXISTS', 'A price already starts then; cancel it first', {
          field: 'effectiveFrom',
        });
      }
      throw error;
    }
    const entry = (await findPrices(tx, productId)).find((p) => p.id === priceId);
    if (!entry) throw new Error('The new price was not found');
    await recordAuditEvent(tx, {
      actor,
      action: 'price.set',
      entityId: unitId,
      data: { productId, priceId, price: entry.price, effectiveFrom: entry.effectiveFrom, markup },
    });
    return { price: entry, markup };
  });
}

/** Use case: cancel a price that has not started. One in force or past stays: set a new price instead. */
export async function cancelScheduledPrice(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  priceId: string,
): Promise<ProductPricesResponse> {
  return withTransaction(db, async (tx) => {
    const price = await lockPrice(tx, productId, priceId);
    if (!price) throw new NotFoundError('No such price of this product', { productId, priceId });
    if (price.started || price.cancelled) {
      throw new AppError('PRICE_IN_FORCE', 'Only a price that has not started can be cancelled', { priceId });
    }
    await cancelPrice(tx, priceId, actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'price.cancelled',
      entityId: price.unitId,
      data: { productId, priceId },
    });
    return { prices: await findPrices(tx, productId), markupCapPercent: await categoryCapOf(tx, productId) };
  });
}
