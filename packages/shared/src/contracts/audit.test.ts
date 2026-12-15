import { describe, expect, it } from 'vitest';
import { AUDIT_ACTION_CODES, AUDIT_ACTIONS } from '../audit.js';
import { AuditEventQuerySchema } from './audit.js';

describe('AUDIT_ACTIONS', () => {
  it('uses dotted lower-case codes, as the audit_event table requires', () => {
    for (const code of AUDIT_ACTION_CODES) expect(code).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    expect(AUDIT_ACTIONS['auth.login'].entity).toBe('user');
  });
});

describe('AuditEventQuerySchema', () => {
  it('defaults the page size and coerces it from the query string', () => {
    expect(AuditEventQuerySchema.parse({}).limit).toBe(100);
    expect(AuditEventQuerySchema.parse({ limit: '20' }).limit).toBe(20);
    expect(AuditEventQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
  });

  it('accepts an action or a prefix of whole parts', () => {
    expect(AuditEventQuerySchema.safeParse({ action: 'auth' }).success).toBe(true);
    expect(AuditEventQuerySchema.safeParse({ action: 'auth.login' }).success).toBe(true);
    expect(AuditEventQuerySchema.safeParse({ action: 'auth.' }).success).toBe(false);
  });

  it('refuses a period that ends before it starts, comparing instants', () => {
    expect(
      AuditEventQuerySchema.safeParse({ from: '2026-12-09T10:00:00+03:00', to: '2026-12-09T07:30:00Z' }).success,
    ).toBe(true);
    expect(AuditEventQuerySchema.safeParse({ from: '2026-12-09T10:00:00Z', to: '2026-12-09T09:00:00Z' }).success).toBe(
      false,
    );
  });

  it('takes a patient number in any case (#117)', () => {
    expect(AuditEventQuerySchema.parse({ patient: ' p000007 ' }).patient).toBe('P000007');
    expect(AuditEventQuerySchema.safeParse({ patient: 'Almaz' }).success).toBe(false);
  });

  it('takes event numbers as digit strings', () => {
    expect(AuditEventQuerySchema.safeParse({ before: '42' }).success).toBe(true);
    expect(AuditEventQuerySchema.safeParse({ before: '0' }).success).toBe(false);
  });
});
