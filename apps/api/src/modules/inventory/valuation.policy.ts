import { Money, type ValuationGrouping, type ValuationRow } from '@pms/shared';

/** One lot at one location with stock, as the ledger values it. */
export interface ValuedLot {
  product: NonNullable<ValuationRow['product']>;
  category: NonNullable<ValuationRow['category']>;
  location: NonNullable<ValuationRow['location']>;
  lot: NonNullable<ValuationRow['lot']>;
  quantity: number;
}

export interface Valuation {
  rows: ValuationRow[];
  total: { lots: number; quantity: number; value: string };
}

const keyOf: Record<ValuationGrouping, (lot: ValuedLot) => string> = {
  lot: (l) => `${l.lot.id}|${l.location.id}`,
  location: (l) => l.location.id,
  product: (l) => l.product.id,
  category: (l) => l.category.id,
};

const nameOf = (row: ValuationRow) =>
  `${row.product?.brandName ?? row.category?.nameEn ?? row.location?.nameEn ?? ''} ${row.lot?.batchNo ?? ''}`;

/**
 * Stock value at cost (#69), summed by the chosen grouping. A lot keeps one cost for life, so each lot's value is
 * its quantity times that cost, exactly (4 decimals); a group's value is the sum of its lots'. Most valuable first.
 */
export function groupValuation(lots: readonly ValuedLot[], groupBy: ValuationGrouping): Valuation {
  const groups = new Map<string, { row: ValuationRow; value: Money }>();
  let total = Money.zero;
  let quantity = 0;
  for (const lot of lots) {
    const value = Money.of(lot.lot.unitCost).times(lot.quantity);
    total = total.plus(value);
    quantity += lot.quantity;
    const key = keyOf[groupBy](lot);
    const group = groups.get(key);
    if (group) {
      group.row.lots += 1;
      group.row.quantity += lot.quantity;
      group.value = group.value.plus(value);
      continue;
    }
    groups.set(key, {
      value,
      row: {
        product: groupBy === 'lot' || groupBy === 'product' ? lot.product : null,
        category: groupBy === 'location' ? null : lot.category,
        location: groupBy === 'lot' || groupBy === 'location' ? lot.location : null,
        lot: groupBy === 'lot' ? lot.lot : null,
        lots: 1,
        quantity: lot.quantity,
        value: '',
      },
    });
  }
  const rows = [...groups.values()]
    .sort((a, b) => b.value.compare(a.value) || nameOf(a.row).localeCompare(nameOf(b.row)))
    .map(({ row, value }) => ({ ...row, value: value.toFixed(4) }));
  return { rows, total: { lots: lots.length, quantity, value: total.toFixed(4) } };
}
