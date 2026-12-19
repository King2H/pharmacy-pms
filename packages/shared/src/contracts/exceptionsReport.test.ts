import { describe, expect, it } from 'vitest';
import { ExceptionDocumentsQuerySchema, ExceptionsReportQuerySchema } from './exceptionsReport.js';

const U = '00000000-0000-7000-8000-000000000001';

describe('exceptions report queries (#138)', () => {
  it('reads a period, this branch by default', () => {
    expect(ExceptionsReportQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      scope: 'branch',
    });
    expect(ExceptionsReportQuerySchema.safeParse({ from: '2026-12-31', to: '2026-12-01' }).success).toBe(false);
  });

  it("opens one user's figure a page at a time", () => {
    expect(
      ExceptionDocumentsQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31', userId: U, kind: 'void' }),
    ).toMatchObject({ page: 1, pageSize: 50, kind: 'void' });
    expect(
      ExceptionDocumentsQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-31', userId: U, kind: 'price' })
        .success,
    ).toBe(false);
  });
});
