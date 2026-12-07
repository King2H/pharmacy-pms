/**
 * Stock quantities (ADR-0004). Every quantity is a whole number of a product's base unit, the smallest unit
 * that can be dispensed (tablet, capsule, bottle, vial). Pack units (strip, box, carton) are a fixed whole
 * number of base units. There is no fractional stock.
 */

/** The largest quantity a PostgreSQL `integer` column holds. */
export const MAX_QUANTITY = 2_147_483_647;

export class QuantityError extends Error {
  override name = 'QuantityError';
}

/** A unit a product is bought or sold in. The base unit has factor 1. */
export interface PackUnit {
  name: string;
  /** Base units in one of this unit. */
  factor: number;
}

export interface QuantityPart {
  unit: PackUnit;
  count: number;
}

export interface QuantityBreakdown {
  negative: boolean;
  /** Largest unit first; units with a count of zero are left out (except for a zero quantity). */
  parts: QuantityPart[];
}

/** Throws unless `value` is a whole number a stock column can hold. Returns it for chaining. */
export function assertQuantity(value: number, what = 'A quantity'): number {
  if (!Number.isInteger(value) || Math.abs(value) > MAX_QUANTITY) {
    throw new QuantityError(`${what} must be a whole number of base units up to ${MAX_QUANTITY}: ${value}`);
  }
  return value;
}

function assertUnit(unit: PackUnit): void {
  if (!Number.isInteger(unit.factor) || unit.factor < 1 || unit.factor > MAX_QUANTITY) {
    throw new QuantityError(`Unit "${unit.name}" must hold a whole number of base units of at least 1: ${unit.factor}`);
  }
}

/**
 * Checks a product's units: each factor a whole number of at least 1, no two units with the same factor,
 * and exactly one base unit (factor 1). Returns them largest first.
 */
export function validateUnits(units: readonly PackUnit[]): PackUnit[] {
  units.forEach(assertUnit);
  const factors = new Set(units.map((u) => u.factor));
  if (factors.size !== units.length)
    throw new QuantityError('Two units of a product cannot hold the same number of base units');
  if (!factors.has(1)) throw new QuantityError('A product needs a base unit (factor 1)');
  return [...units].sort((a, b) => b.factor - a.factor);
}

/** `count` of `unit` in base units: 3 strips of 10 → 30. */
export function toBaseUnits(count: number, unit: PackUnit): number {
  assertUnit(unit);
  assertQuantity(count, 'A count');
  return assertQuantity(count * unit.factor, `${count} × ${unit.name}`);
}

/** How many whole `unit`s fit in `baseQuantity`, and what is left over: 35 tablets → 3 strips + 5. */
export function fromBaseUnits(baseQuantity: number, unit: PackUnit): { count: number; remainder: number } {
  assertUnit(unit);
  assertQuantity(baseQuantity);
  const count = Math.trunc(baseQuantity / unit.factor);
  return { count, remainder: baseQuantity - count * unit.factor };
}

/**
 * Splits a base quantity into the product's units, largest first: 342 tablets with Box = 100 and
 * Strip = 10 → 3 Box + 4 Strip + 2 Tablet.
 */
export function breakdown(baseQuantity: number, units: readonly PackUnit[]): QuantityBreakdown {
  const sorted = validateUnits(units);
  assertQuantity(baseQuantity);
  const negative = baseQuantity < 0;
  let left = Math.abs(baseQuantity);
  const parts: QuantityPart[] = [];
  for (const unit of sorted) {
    const count = Math.floor(left / unit.factor);
    left -= count * unit.factor;
    if (count > 0) parts.push({ unit, count });
  }
  if (parts.length === 0) parts.push({ unit: sorted[sorted.length - 1] as PackUnit, count: 0 });
  return { negative, parts };
}

/** For display: "3 Box + 4 Strip + 2 Tablet", "-1 Strip", "0 Tablet". Unit names are the product's own. */
export function formatQuantity(baseQuantity: number, units: readonly PackUnit[]): string {
  const { negative, parts } = breakdown(baseQuantity, units);
  const text = parts.map((p) => `${p.count} ${p.unit.name}`).join(' + ');
  return negative ? `-${text}` : text;
}
