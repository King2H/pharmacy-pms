import { describe, expect, it } from 'vitest';
import { barcodeProblem, gtinCheckDigit, internalBarcode, isValidGtin } from './barcode.js';

describe('GTIN check digits', () => {
  it('match published examples (EAN-13, EAN-8, UPC-A, GTIN-14)', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1); // 4006381333931
    expect(isValidGtin('4006381333931')).toBe(true);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('10012345678902')).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('ABCDEFGH')).toBe(false);
    expect(() => gtinCheckDigit('12a')).toThrow('Not digits');
  });
});

describe('barcodeProblem', () => {
  it('accepts valid GTINs and Code 128 text, refuses spaces, short codes and wrong check digits', () => {
    expect(barcodeProblem('4006381333931')).toBeUndefined();
    expect(barcodeProblem('PAN-STRIP-01')).toBeUndefined();
    expect(barcodeProblem('123456')).toBeUndefined();
    expect(barcodeProblem('has space')).toContain('without spaces');
    expect(barcodeProblem('abc')).toContain('4 to 48');
    expect(barcodeProblem('4006381333932')).toContain('check digit');
  });
});

describe('internalBarcode', () => {
  it('numbers EAN-13s in the in-store range 20', () => {
    expect(internalBarcode(1)).toBe('2000000000015');
    expect(isValidGtin(internalBarcode(123_456))).toBe(true);
    expect(internalBarcode(9_999_999_999)).toMatch(/^209999999999\d$/);
    expect(() => internalBarcode(0)).toThrow();
    expect(() => internalBarcode(1.5)).toThrow();
  });
});
