import { CODE128_PATTERNS, barcodeSymbol } from './barcodeSymbol.js';

const width = (pattern: string) => [...pattern].reduce((sum, digit) => sum + Number(digit), 0);

describe('barcodeSymbol', () => {
  it('has 107 distinct Code 128 patterns of 11 modules, the stop of 13', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    CODE128_PATTERNS.slice(0, 106).forEach((pattern) => expect(width(pattern)).toBe(11));
    expect(width(CODE128_PATTERNS[106] as string)).toBe(13);
  });

  it('draws a valid EAN-13 as 95 modules with its guards', () => {
    const symbol = barcodeSymbol('4006381333931');
    expect(symbol.type).toBe('EAN-13');
    expect(symbol.modules).toHaveLength(95);
    expect(symbol.modules.slice(0, 3)).toEqual([true, false, true]);
    expect(symbol.modules.slice(45, 50)).toEqual([false, true, false, true, false]);
    expect(symbol.modules.slice(92)).toEqual([true, false, true]);
  });

  it('draws a UPC-A as EAN-13 with a leading zero', () => {
    expect(barcodeSymbol('036000291452')).toEqual(barcodeSymbol('0036000291452'));
  });

  it('draws anything else as Code 128: start, data, checksum and stop', () => {
    for (const code of ['4006381333932', '96385074', 'PAN-STRIP-01']) {
      const symbol = barcodeSymbol(code);
      expect(symbol.type).toBe('Code 128');
      expect(symbol.modules).toHaveLength(11 * (code.length + 2) + 13);
    }
  });
});
