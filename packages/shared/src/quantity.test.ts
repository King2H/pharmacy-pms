import { describe, expect, it } from 'vitest';
import {
  assertQuantity,
  breakdown,
  formatQuantity,
  fromBaseUnits,
  MAX_QUANTITY,
  QuantityError,
  toBaseUnits,
  validateUnits,
  type PackUnit,
} from './quantity.js';

const tablet: PackUnit = { name: 'Tablet', factor: 1 };
const strip: PackUnit = { name: 'Strip', factor: 10 };
const box: PackUnit = { name: 'Box', factor: 100 };
const units = [tablet, box, strip];

describe('assertQuantity', () => {
  it('accepts whole numbers a PostgreSQL integer holds', () => {
    expect(assertQuantity(0)).toBe(0);
    expect(assertQuantity(-5)).toBe(-5);
    expect(assertQuantity(MAX_QUANTITY)).toBe(MAX_QUANTITY);
  });

  it('refuses fractions and values too large for the column', () => {
    expect(() => assertQuantity(1.5)).toThrow(QuantityError);
    expect(() => assertQuantity(MAX_QUANTITY + 1)).toThrow('up to 2147483647');
    expect(() => assertQuantity(Number.NaN)).toThrow('whole number');
    expect(() => assertQuantity(0.5, 'A count')).toThrow(/^A count/);
  });
});

describe('validateUnits', () => {
  it('returns the units largest first', () => {
    expect(validateUnits(units).map((u) => u.name)).toEqual(['Box', 'Strip', 'Tablet']);
  });

  it('needs exactly one base unit and distinct factors', () => {
    expect(() => validateUnits([strip, box])).toThrow('needs a base unit');
    expect(() => validateUnits([tablet, strip, { name: 'Blister', factor: 10 }])).toThrow('same number');
  });

  it('refuses factors that are not whole numbers of at least 1', () => {
    expect(() => validateUnits([tablet, { name: 'Half', factor: 0.5 }])).toThrow('Unit "Half"');
    expect(() => validateUnits([tablet, { name: 'None', factor: 0 }])).toThrow('at least 1');
    expect(() => validateUnits([tablet, { name: 'Huge', factor: MAX_QUANTITY + 1 }])).toThrow('at least 1');
  });
});

describe('conversion', () => {
  it('converts pack counts to base units', () => {
    expect(toBaseUnits(3, strip)).toBe(30);
    expect(toBaseUnits(2, box)).toBe(200);
    expect(toBaseUnits(-1, strip)).toBe(-10);
  });

  it('refuses counts that overflow the stock column', () => {
    expect(() => toBaseUnits(30_000_000, box)).toThrow('30000000 × Box');
    expect(() => toBaseUnits(1.5, strip)).toThrow(/^A count/);
  });

  it('converts base units to whole packs and a remainder', () => {
    expect(fromBaseUnits(35, strip)).toEqual({ count: 3, remainder: 5 });
    expect(fromBaseUnits(9, strip)).toEqual({ count: 0, remainder: 9 });
    expect(fromBaseUnits(-35, strip)).toEqual({ count: -3, remainder: -5 });
  });
});

describe('breakdown and formatQuantity', () => {
  it('splits into packs and loose units, largest first', () => {
    expect(formatQuantity(342, units)).toBe('3 Box + 4 Strip + 2 Tablet');
    expect(formatQuantity(300, units)).toBe('3 Box');
    expect(formatQuantity(7, units)).toBe('7 Tablet');
    expect(formatQuantity(110, units)).toBe('1 Box + 1 Strip');
  });

  it('shows negative quantities (adjustments, returns) with a sign', () => {
    expect(formatQuantity(-12, units)).toBe('-1 Strip + 2 Tablet');
    expect(breakdown(-12, units).negative).toBe(true);
  });

  it('shows zero in the base unit', () => {
    expect(formatQuantity(0, units)).toBe('0 Tablet');
    expect(breakdown(0, units)).toEqual({ negative: false, parts: [{ unit: tablet, count: 0 }] });
  });

  it('works when pack factors do not divide each other', () => {
    const week: PackUnit = { name: 'Blister', factor: 7 };
    const carton: PackUnit = { name: 'Carton', factor: 30 };
    expect(formatQuantity(45, [tablet, week, carton])).toBe('1 Carton + 2 Blister + 1 Tablet');
  });

  it('works for products sold only in their base unit', () => {
    expect(formatQuantity(4, [{ name: 'Bottle', factor: 1 }])).toBe('4 Bottle');
  });
});
