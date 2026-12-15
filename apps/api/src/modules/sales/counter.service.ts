import { businessDate, Money, type CounterProduct, type CounterSettings } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { discountLimit } from '../approvals/index.js';
import { saleUnitsOfProducts } from '../catalogue/index.js';
import { saleAvailability } from '../inventory/index.js';
import { findBranch } from '../organization/index.js';
import { findCurrentUnitPrices } from '../pricing/index.js';
import { readSetting } from '../settings/index.js';

/**
 * Use case: the settings the counter needs to show the total a sale will record (#88), and the seller's discount
 * limit, so it asks for an approval before sending a discount above it (#89).
 */
export async function counterSettings(db: Queryable, branchId: string, userId: string): Promise<CounterSettings> {
  return {
    cashRounding: await readSetting(db, 'pos.cash_rounding', branchId),
    counterMode: await readSetting(db, 'pos.counter_mode', branchId),
    discountLimitPercent: await discountLimit(db, userId),
  };
}

/**
 * Use case: a product as the counter sells it now (#88): its active sellable units with a price in force, what a sale
 * could take (by the rule sales allocate by) and the expiry of the lot FEFO would take first. A product that is
 * switched off is not found.
 */
export async function counterProduct(db: Queryable, branchId: string, productId: string): Promise<CounterProduct> {
  const units = await saleUnitsOfProducts(db, [productId]);
  const product = units[0];
  if (!product?.productActive) throw new NotFoundError('No such product on sale', { id: productId });
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  const [prices, availability] = await Promise.all([
    findCurrentUnitPrices(db, [productId]),
    saleAvailability(db, branchId, [productId], businessDate(new Date(), branch.timeZone)),
  ]);
  const priceOf = new Map(prices.map((price) => [price.unitId, Money.of(price.price).toFixed()]));
  const stock = availability.get(productId) ?? { sellable: 0, nearestExpiry: null };
  return {
    id: product.productId,
    internalCode: product.internalCode,
    brandName: product.brandName,
    productClass: product.productClass,
    genericId: product.genericId,
    sellable: stock.sellable,
    nearestExpiry: stock.nearestExpiry,
    units: units
      .filter((unit) => unit.unitActive && unit.unitSellable && priceOf.has(unit.unitId))
      .map((unit) => ({
        id: unit.unitId,
        nameEn: unit.nameEn,
        nameAm: unit.nameAm,
        factor: unit.factor,
        price: priceOf.get(unit.unitId) as string,
      })),
  };
}
