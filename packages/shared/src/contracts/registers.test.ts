import { describe, expect, it } from 'vitest';
import {
  ControlledRegisterQuerySchema,
  ControlledSignOffRequestSchema,
  DispensingHistoryQuerySchema,
  PrescriptionRegisterQuerySchema,
} from './registers.js';
import { StockCountLineQuerySchema } from './stockCounts.js';

const issues = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  result.error?.issues.map((issue) => [issue.path.join('.'), issue.message]);

describe('the registers (#114)', () => {
  it('reads a period that ends after it starts and spans at most a year', () => {
    expect(ControlledRegisterQuerySchema.parse({})).toEqual({});
    expect(ControlledRegisterQuerySchema.parse({ from: '2026-01-01', to: '2026-12-31' })).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    });
    expect(issues(ControlledRegisterQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-31' }))).toEqual([
      ['to', 'The period ends before it starts'],
    ]);
    expect(issues(ControlledRegisterQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-02' }))).toEqual([
      ['to', 'At most 366 days at a time'],
    ]);
  });

  it('pages the prescription register and a patient history', () => {
    expect(PrescriptionRegisterQuerySchema.parse({ kind: 'controlled', page: '2' })).toEqual({
      kind: 'controlled',
      page: 2,
      pageSize: 50,
    });
    expect(PrescriptionRegisterQuerySchema.safeParse({ pageSize: '201' }).success).toBe(false);
    expect(DispensingHistoryQuerySchema.parse({})).toEqual({ page: 1, pageSize: 50 });
  });

  it('signs off a count with a note, or none', () => {
    expect(ControlledSignOffRequestSchema.parse({})).toEqual({ note: null });
    expect(ControlledSignOffRequestSchema.parse({ note: '   ' })).toEqual({ note: null });
    expect(ControlledSignOffRequestSchema.parse({ note: ' Two broken ' })).toEqual({ note: 'Two broken' });
    expect(ControlledSignOffRequestSchema.safeParse({ note: 'x'.repeat(501) }).success).toBe(false);
  });

  it('lists only the controlled lines of a count when asked', () => {
    expect(StockCountLineQuerySchema.parse({ controlled: 'true' })).toMatchObject({ controlled: true });
    expect(StockCountLineQuerySchema.parse({ controlled: 'false' })).toMatchObject({ controlled: false });
  });
});
