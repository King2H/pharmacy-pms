import { describe, expect, it } from 'vitest';
import { AMOUNT_PATTERN, Money, MoneyError, UNIT_COST_PATTERN } from './money.js';

const m = (value: string | number) => Money.of(value);

describe('Money.of', () => {
  it('reads decimal strings exactly, with up to 4 decimal places', () => {
    expect(m('1234.50').toString()).toBe('1234.50');
    expect(m('3.1250').toString()).toBe('3.125');
    expect(m('-0.0001').toString()).toBe('-0.0001');
    expect(m(' +7 ').toString()).toBe('7.00');
    expect(m(12).toString()).toBe('12.00');
    expect(Money.of(5n).toString()).toBe('5.00');
  });

  it('refuses floats, more than 4 decimal places and text that is not a number', () => {
    expect(() => m(0.1)).toThrow(MoneyError);
    expect(() => m(Number.MAX_SAFE_INTEGER + 2)).toThrow('whole number');
    expect(() => m('1.23456')).toThrow('at most 4 decimal places');
    expect(() => m('1,234.50')).toThrow('not a decimal number');
    expect(() => m('')).toThrow('not a decimal number');
    expect(() => m('1e3')).toThrow('not a decimal number');
  });

  it('avoids the floating-point error 0.1 + 0.2', () => {
    expect(m('0.1').plus(m('0.2')).equals(m('0.3'))).toBe(true);
  });
});

describe('arithmetic', () => {
  it('adds, subtracts, negates and takes absolute values', () => {
    expect(m('10.25').plus(m('4.75')).toString()).toBe('15.00');
    expect(m('10').minus(m('12.5')).toString()).toBe('-2.50');
    expect(m('3').negate().toString()).toBe('-3.00');
    expect(m('-3').abs().toString()).toBe('3.00');
    expect(m('3').abs().toString()).toBe('3.00');
  });

  it('sums lists, including the empty list', () => {
    expect(Money.sum([m('1.10'), m('2.20'), m('3.30')]).toString()).toBe('6.60');
    expect(Money.sum([]).isZero()).toBe(true);
  });

  it('multiplies by quantities and decimal factors, rounding to 4 places', () => {
    expect(m('45.00').times(3).toString()).toBe('135.00');
    expect(m('10.00').times('0.15').toString()).toBe('1.50');
    expect(m('0.3333').times('0.5').toString()).toBe('0.1667');
    expect(m('-0.3333').times('0.5').toString()).toBe('-0.1667');
    expect(m('2').times(-3n).toString()).toBe('-6.00');
  });

  it('takes percentages', () => {
    expect(m('200').percent('15').toString()).toBe('30.00');
    expect(m('99.99').percent('2.5').toString()).toBe('2.4998');
    expect(m('99.99').percent(15).round().toString()).toBe('15.00');
  });

  it('divides into unit costs, rounding to 4 places', () => {
    expect(m('100').dividedBy(3).toString()).toBe('33.3333');
    expect(m('200').dividedBy(3).toString()).toBe('66.6667');
    expect(m('-200').dividedBy(3).toString()).toBe('-66.6667');
    expect(m('10').dividedBy('0.5').toString()).toBe('20.00');
    expect(m('10').dividedBy(-4).toString()).toBe('-2.50');
    expect(m('-10').dividedBy('-3').toString()).toBe('3.3333');
    expect(() => m('10').dividedBy(0)).toThrow('divide money by zero');
  });
});

describe('rounding (half away from zero)', () => {
  it('rounds to 2 places by default and to any of 0–4', () => {
    expect(m('1.005').round().toString()).toBe('1.01');
    expect(m('1.0049').round().toString()).toBe('1.00');
    expect(m('-1.005').round().toString()).toBe('-1.01');
    expect(m('2.5').round(0).toString()).toBe('3.00');
    expect(m('-2.5').round(0).toString()).toBe('-3.00');
    expect(m('1.2345').round(4).toString()).toBe('1.2345');
  });

  it('refuses decimal places outside 0–4', () => {
    expect(() => m('1').round(5)).toThrow('from 0 to 4');
    expect(() => m('1').round(-1)).toThrow('from 0 to 4');
    expect(() => m('1').round(1.5)).toThrow('from 0 to 4');
  });

  it('rounds cash to an increment', () => {
    expect(m('12.24').roundToIncrement(m('0.50')).toString()).toBe('12.00');
    expect(m('12.25').roundToIncrement(m('0.50')).toString()).toBe('12.50');
    expect(m('12.74').roundToIncrement(m('1')).toString()).toBe('13.00');
    expect(() => m('12').roundToIncrement(Money.zero)).toThrow('more than zero');
    expect(() => m('12').roundToIncrement(m('-1'))).toThrow('more than zero');
  });
});

describe('allocate', () => {
  it('splits an amount in proportion, the parts adding up exactly', () => {
    const parts = m('100.00').allocate([1, 1, 1]);
    expect(parts.map(String)).toEqual(['33.34', '33.33', '33.33']);
    expect(Money.sum(parts).equals(m('100.00'))).toBe(true);
  });

  it('gives leftover cents to the largest remainders', () => {
    expect(m('10.00').allocate([1, 2, 3]).map(String)).toEqual(['1.67', '3.33', '5.00']);
    expect(m('0.05').allocate([1, 1, 1, 1, 1, 1]).map(String)).toEqual([
      '0.01',
      '0.01',
      '0.01',
      '0.01',
      '0.01',
      '0.00',
    ]);
  });

  it('splits negative amounts and allows zero weights', () => {
    const parts = m('-10.00').allocate([0, 1, 2]);
    expect(parts.map(String)).toEqual(['0.00', '-3.33', '-6.67']);
    expect(Money.sum(parts).equals(m('-10.00'))).toBe(true);
  });

  it('splits in whole birr when asked', () => {
    expect(m('10').allocate([1, 2], 0).map(String)).toEqual(['3.00', '7.00']);
  });

  it('refuses amounts not yet rounded and bad weights', () => {
    expect(() => m('10.005').allocate([1, 1])).toThrow('Round the amount');
    expect(() => m('10').allocate([])).toThrow('non-empty');
    expect(() => m('10').allocate([1, -1])).toThrow('not negative');
    expect(() => m('10').allocate([1.5])).toThrow('whole numbers');
    expect(() => m('10').allocate([0, 0])).toThrow('more than zero');
  });
});

describe('comparison', () => {
  it('compares without floating point', () => {
    expect(m('1.10').compare(m('1.1'))).toBe(0);
    expect(m('1.09').compare(m('1.1'))).toBe(-1);
    expect(m('1.11').compare(m('1.1'))).toBe(1);
    expect(m('1').lessThan(m('2'))).toBe(true);
    expect(m('2').greaterThan(m('1'))).toBe(true);
    expect(m('1').equals(m('1.0000'))).toBe(true);
  });

  it('knows its sign', () => {
    expect(Money.zero.isZero()).toBe(true);
    expect(m('-1').isNegative()).toBe(true);
    expect(m('1').isPositive()).toBe(true);
    expect(m('0').isPositive()).toBe(false);
  });

  it('finds the minimum and maximum', () => {
    expect(Money.min(m('3'), m('1'), m('2')).toString()).toBe('1.00');
    expect(Money.max(m('3'), m('5'), m('2')).toString()).toBe('5.00');
    expect(Money.min(m('3')).toString()).toBe('3.00');
  });
});

describe('output', () => {
  it('writes fixed decimal places', () => {
    expect(m('1234.5').toFixed()).toBe('1234.50');
    expect(m('0.05').toFixed()).toBe('0.05');
    expect(m('-0.05').toFixed()).toBe('-0.05');
    expect(m('1234.5').toFixed(0)).toBe('1235');
    expect(m('3.1250').toFixed(4)).toBe('3.1250');
  });

  it('serializes to JSON as a string, never a number', () => {
    expect(JSON.stringify({ total: m('90.00'), unitCost: m('3.1250') })).toBe('{"total":"90.00","unitCost":"3.125"}');
  });

  it('formats ETB for English and Amharic', () => {
    expect(m('1234567.5').format('en')).toBe('ETB 1,234,567.50');
    expect(m('1234567.5').format('am')).toBe('1,234,567.50 ብር');
    expect(m('-999.999').format('en')).toBe('ETB -1,000.00');
    expect(m('12.3').format('en', 0)).toBe('ETB 12');
    expect(m('0').format('am')).toBe('0.00 ብር');
  });
});

describe('contract patterns', () => {
  it('accept amounts with up to 2 decimals and unit costs with up to 4', () => {
    expect(AMOUNT_PATTERN.test('1234.50')).toBe(true);
    expect(AMOUNT_PATTERN.test('-1')).toBe(true);
    expect(AMOUNT_PATTERN.test('1.234')).toBe(false);
    expect(AMOUNT_PATTERN.test('1234567890123')).toBe(false);
    expect(UNIT_COST_PATTERN.test('3.1250')).toBe(true);
    expect(UNIT_COST_PATTERN.test('3.12500')).toBe(false);
  });
});
