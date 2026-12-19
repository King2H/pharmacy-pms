import { daysBetween, Money, type SlowStockReason, type SlowStockRow, type StockMovementRow } from '@pms/shared';
import type { MovementRow, ProductSales } from './stockReports.repository.js';
import type { ValuedLot } from './valuation.policy.js';

/**
 * A movement history's rows (#137): each movement split into in and out, with the balance after it, counted on from
 * the balance before the period. Its cost and value only for costs.view.
 */
export function withRunningBalance(
  opening: number,
  movements: readonly MovementRow[],
  withCost: boolean,
): Omit<StockMovementRow, 'document'>[] {
  let balance = opening;
  return movements.map((m) => {
    balance += m.quantity;
    return {
      id: m.id,
      businessDate: m.businessDate,
      at: m.at,
      movementType: m.movementType,
      branchCode: m.branchCode,
      location: m.location,
      lot: m.lot,
      quantityIn: Math.max(m.quantity, 0),
      quantityOut: Math.max(-m.quantity, 0),
      balance,
      unitCost: withCost ? m.unitCost : null,
      value: withCost ? Money.of(m.unitCost).times(m.quantity).toFixed(4) : null,
    };
  });
}

export interface SlowStockRules {
  /** End of the period: what is held then, and the days without a sale up to it. */
  to: string;
  /** Days in the period, for the rate of sale. */
  periodDays: number;
  /** Listed after this many days without a sale. */
  days: number;
  /** Listed when the period's sales are less than this percentage of what is held; null: not used. */
  salesShare: number | null;
  withCost: boolean;
}

/**
 * Slow-moving and dead stock (#137): the products held at the end of the period that have gone `days` without a sale
 * (counted from when stock first came in if they never sold), or whose sales in the period are less than
 * `salesShare` percent of what is held. Each at the cost of its own lots, as the valuation values them, so the value
 * of the rows is the valuation of those lots. The nearest expiry first, so slow stock that will expire is seen first.
 */
export function slowStock(
  lots: readonly ValuedLot[],
  sales: readonly ProductSales[],
  rules: SlowStockRules,
): { rows: SlowStockRow[]; totals: { products: number; quantity: number; value: string | null } } {
  const held = new Map<string, { first: ValuedLot; quantity: number; value: Money; nearest: ValuedLot['lot'] }>();
  for (const lot of lots) {
    const value = Money.of(lot.lot.unitCost).times(lot.quantity);
    const product = held.get(lot.product.id);
    if (!product) {
      held.set(lot.product.id, { first: lot, quantity: lot.quantity, value, nearest: lot.lot });
      continue;
    }
    product.quantity += lot.quantity;
    product.value = product.value.plus(value);
    if (lot.lot.expiryDate < product.nearest.expiryDate) product.nearest = lot.lot;
  }
  const salesOf = new Map(sales.map((s) => [s.productId, s]));
  const rows: (SlowStockRow & { worth: Money })[] = [];
  for (const [productId, product] of held) {
    const sale = salesOf.get(productId);
    const sold = sale?.sold ?? 0;
    const since = sale?.lastSaleDate ?? sale?.firstInDate ?? null;
    const daysWithoutSale = since === null ? 0 : daysBetween(since, rules.to);
    const reasons: SlowStockReason[] = [];
    if (daysWithoutSale >= rules.days) reasons.push('no_sale');
    if (rules.salesShare !== null && sold * 100 < rules.salesShare * product.quantity) reasons.push('low_sales');
    if (reasons.length === 0) continue;
    rows.push({
      product: product.first.product,
      category: product.first.category,
      reasons,
      quantity: product.quantity,
      value: rules.withCost ? product.value.toFixed(4) : null,
      worth: product.value,
      lastSaleDate: sale?.lastSaleDate ?? null,
      daysWithoutSale,
      soldInPeriod: sold,
      daysOfCover: sold > 0 ? Math.floor((product.quantity * rules.periodDays) / sold) : null,
      nearestExpiry: { date: product.nearest.expiryDate, precision: product.nearest.expiryPrecision },
    });
  }
  rows.sort(
    (a, b) =>
      a.nearestExpiry.date.localeCompare(b.nearestExpiry.date) ||
      b.quantity - a.quantity ||
      a.product.brandName.localeCompare(b.product.brandName),
  );
  const value = Money.sum(rows.map((r) => r.worth));
  return {
    rows: rows.map(({ worth: _worth, ...row }) => row),
    totals: {
      products: rows.length,
      quantity: rows.reduce((sum, r) => sum + r.quantity, 0),
      value: rules.withCost ? value.toFixed(4) : null,
    },
  };
}
