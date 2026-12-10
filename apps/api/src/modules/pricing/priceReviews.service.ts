import {
  Money,
  checkMarkup,
  costChangePercent,
  markupPercent,
  maxPriceWithin,
  priceReviewReasons,
  type KeepPricesRequest,
  type PriceReviewItem,
  type PriceReviewResponse,
  type ProductCost,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { productExists } from '../catalogue/index.js';
import { readSetting } from '../settings/index.js';
import { latestCosts } from './costs.js';
import { findReviewProducts, insertPriceReview, type ReviewProduct } from './priceReviews.repository.js';

/** Use case: the cost pricing compares a product's prices with, and how it moved from the one before. */
export async function getProductCost(db: Queryable, productId: string): Promise<ProductCost> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { productId });
  const cost = (await latestCosts(db, [productId])).get(productId);
  if (!cost) return { baseUnitCost: null, previousBaseUnitCost: null, changePercent: null, receivedAt: null };
  return {
    baseUnitCost: cost.baseUnitCost,
    previousBaseUnitCost: cost.previousBaseUnitCost,
    changePercent: costChangePercent(
      cost.previousBaseUnitCost === null ? null : Money.of(cost.previousBaseUnitCost),
      Money.of(cost.baseUnitCost),
    ),
    receivedAt: cost.receivedAt,
  };
}

/**
 * Use case: the products whose prices are worth a look. A product is listed when its latest cost arrived after its
 * prices were last set or kept, and the prices no longer fit it (`priceReviewReasons`). Setting a price, or keeping
 * them, takes it off the list until the next cost.
 */
export async function listPriceReviews(db: Queryable): Promise<PriceReviewResponse> {
  const thresholdPercent = await readSetting(db, 'pricing.review_cost_change_percent', null);
  const costs = await latestCosts(db, null);
  const products = await findReviewProducts(db, [...costs.keys()]);
  const items: PriceReviewItem[] = [];
  for (const product of products) {
    const cost = costs.get(product.productId);
    if (!cost || !costIsNewer(cost.receivedAt, product)) continue;
    const item = reviewItem(product, cost, thresholdPercent);
    if (item) items.push(item);
  }
  items.sort((a, b) => b.costReceivedAt.localeCompare(a.costReceivedAt) || a.brandName.localeCompare(b.brandName));
  return { thresholdPercent, items };
}

const costIsNewer = (receivedAt: string, product: ReviewProduct) =>
  product.decidedAt === null || Date.parse(receivedAt) > Date.parse(product.decidedAt);

function reviewItem(
  product: ReviewProduct,
  cost: { baseUnitCost: string; previousBaseUnitCost: string | null; receivedAt: string },
  thresholdPercent: number,
): PriceReviewItem | null {
  const baseUnitCost = Money.of(cost.baseUnitCost);
  const previous = cost.previousBaseUnitCost === null ? null : Money.of(cost.previousBaseUnitCost);
  const reasons = priceReviewReasons({
    baseUnitCost,
    previousBaseUnitCost: previous,
    thresholdPercent,
    capPercent: product.capPercent,
    units: product.units.map((unit) => ({
      factor: unit.factor,
      price: unit.price === null ? null : Money.of(unit.price),
    })),
  });
  if (reasons.length === 0) return null;
  return {
    productId: product.productId,
    internalCode: product.internalCode,
    brandName: product.brandName,
    baseUnitCost: cost.baseUnitCost,
    previousBaseUnitCost: cost.previousBaseUnitCost,
    changePercent: costChangePercent(previous, baseUnitCost),
    costReceivedAt: cost.receivedAt,
    reasons,
    units: product.units.map((unit) => {
      const unitCost = baseUnitCost.times(unit.factor);
      const price = unit.price === null ? null : Money.of(unit.price);
      const markup =
        price === null
          ? null
          : checkMarkup({ price, factor: unit.factor, baseUnitCost, capPercent: product.capPercent });
      return {
        ...unit,
        cost: unitCost.toFixed(2),
        markupPercent: price === null ? null : markupPercent(price, unitCost),
        belowCost: price !== null && price.lessThan(unitCost),
        aboveCap: markup?.status === 'above_cap',
        maxPrice: product.capPercent === null ? null : maxPriceWithin(unitCost, product.capPercent).toFixed(2),
      };
    }),
  };
}

/**
 * Use case: keep a product's prices after reviewing them against its latest cost. Refused when a newer cost has
 * arrived since the review screen was loaded: the prices are to be weighed against that one.
 */
export async function keepPrices(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  input: KeepPricesRequest,
): Promise<void> {
  await withTransaction(db, async (tx) => {
    if (!(await productExists(tx, productId))) throw new NotFoundError('No such product', { productId });
    const cost = (await latestCosts(tx, [productId])).get(productId);
    if (!cost) throw new NotFoundError('The product has no cost to review its prices against', { productId });
    if (!Money.of(cost.baseUnitCost).equals(Money.of(input.baseUnitCost))) {
      throw new AppError('COST_CHANGED', 'A newer cost has arrived; review the prices against it', {
        baseUnitCost: cost.baseUnitCost,
      });
    }
    await insertPriceReview(tx, { productId, baseUnitCost: cost.baseUnitCost, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'price.reviewed',
      entityId: productId,
      data: { baseUnitCost: cost.baseUnitCost, previousBaseUnitCost: cost.previousBaseUnitCost },
    });
  });
}
