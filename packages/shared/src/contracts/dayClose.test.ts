import { describe, expect, it } from 'vitest';
import { CloseDayRequestSchema, DayReportQuerySchema } from './dayClose.js';

describe('day close contracts', () => {
  it('closes one business date, with an optional note', () => {
    expect(CloseDayRequestSchema.parse({ businessDate: '2026-12-14' })).toEqual({
      businessDate: '2026-12-14',
      note: null,
    });
    expect(CloseDayRequestSchema.parse({ businessDate: '2026-12-14', note: '  ' }).note).toBeNull();
    expect(CloseDayRequestSchema.parse({ businessDate: '2026-12-14', note: ' Counted ' }).note).toBe('Counted');
    expect(CloseDayRequestSchema.safeParse({ businessDate: '14/12/2026' }).success).toBe(false);
    expect(CloseDayRequestSchema.safeParse({ businessDate: '2026-12-14', note: 'x'.repeat(501) }).success).toBe(false);
  });

  it('reads a day, today by default', () => {
    expect(DayReportQuerySchema.parse({})).toEqual({});
    expect(DayReportQuerySchema.safeParse({ date: 'today' }).success).toBe(false);
  });
});
