import { describe, expect, it } from 'vitest';
import { changeDateRefusal, earliestRegimeStart, regimeOn, summarize } from './tax.policy.js';

describe('tax change dates', () => {
  it('start after today; a regime on the first day of a Gregorian or Ethiopian month', () => {
    expect(changeDateRefusal('2025-06-10', '2025-06-10', 'rate')).toBe('past');
    expect(changeDateRefusal('2025-06-11', '2025-06-10', 'rate')).toBeNull();
    expect(changeDateRefusal('2025-06-11', '2025-06-10', 'regime')).toBe('period');
    expect(changeDateRefusal('2025-07-01', '2025-06-10', 'regime')).toBeNull();
    // Sene 1, 2017 E.C.
    expect(changeDateRefusal('2025-06-08', '2025-06-01', 'regime')).toBeNull();
    expect(earliestRegimeStart('2025-06-10')).toBe('2025-07-01');
    expect(earliestRegimeStart('2025-06-01')).toBe('2025-06-08');
  });

  it('knows the regime of a day', () => {
    const regimes = [
      { effectiveFrom: '2000-01-01', regime: 'turnover_tax' as const },
      { effectiveFrom: '2025-07-01', regime: 'vat' as const },
    ];
    expect(regimeOn(regimes, '2025-06-30')).toBe('turnover_tax');
    expect(regimeOn(regimes, '2025-07-01')).toBe('vat');
    expect(regimeOn([], '2025-07-01')).toBe('turnover_tax');
  });
});

describe('the tax summary', () => {
  const rules = {
    regimes: [
      { effectiveFrom: '2000-01-01', regime: 'turnover_tax' as const },
      { effectiveFrom: '2025-07-03', regime: 'vat' as const },
    ],
    turnoverRates: [
      { effectiveFrom: '2000-01-01', ratePercent: '2' },
      { effectiveFrom: '2025-07-02', ratePercent: '3' },
    ],
  };
  const days = ['2025-07-01', '2025-07-02', '2025-07-03'].map((day) => ({ from: day, to: day }));

  it('adds up each row, works out turnover tax at the rate and regime of each day, and totals the rows', () => {
    const summary = summarize(
      { from: '2025-07-01', to: '2025-07-03' },
      days,
      [
        { day: '2025-07-01', sales: '100.50', salesVat: '0.00', returns: '0.00', returnsVat: '0.00' },
        { day: '2025-07-02', sales: '200.00', salesVat: '0.00', returns: '50.00', returnsVat: '0.00' },
        { day: '2025-07-03', sales: '115.00', salesVat: '15.00', returns: '23.00', returnsVat: '3.00' },
      ],
      [
        { day: '2025-07-03', supplierInvoices: '30.00', creditNotes: '5.00', expenses: '2.00' },
        { day: '2025-07-04', supplierInvoices: '99.00', creditNotes: '0.00', expenses: '0.00' },
      ],
      rules,
    );
    expect(summary.regimes).toEqual([
      { regime: 'turnover_tax', from: '2025-07-01', to: '2025-07-02' },
      { regime: 'vat', from: '2025-07-03', to: '2025-07-03' },
    ]);
    expect(
      summary.rows.map((r) => [r.from, r.netSales, r.turnoverTax, r.outputVat, r.inputVat, r.vatDifference]),
    ).toEqual([
      ['2025-07-01', '100.50', '2.01', '0.00', '0.00', '0.00'],
      ['2025-07-02', '150.00', '4.50', '0.00', '0.00', '0.00'],
      ['2025-07-03', '92.00', '0.00', '12.00', '27.00', '-15.00'],
    ]);
    expect(summary.totals).toEqual({
      sales: '415.50',
      returns: '73.00',
      netSales: '342.50',
      outputVat: '12.00',
      inputVat: '27.00',
      vatDifference: '-15.00',
      turnoverTax: '6.51',
    });
  });

  it('rounds turnover tax once a row has added up its days', () => {
    const summary = summarize(
      { from: '2025-07-01', to: '2025-07-02' },
      [{ from: '2025-07-01', to: '2025-07-02' }],
      [
        { day: '2025-07-01', sales: '0.25', salesVat: '0', returns: '0', returnsVat: '0' },
        { day: '2025-07-02', sales: '0.25', salesVat: '0', returns: '0', returnsVat: '0' },
      ],
      [],
      { ...rules, turnoverRates: [{ effectiveFrom: '2000-01-01', ratePercent: '2' }] },
    );
    // 0.005 + 0.005 = 0.01, where rounding each day would give 0.02.
    expect(summary.totals.turnoverTax).toBe('0.01');
  });
});
