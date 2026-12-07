import { describe, expect, it } from 'vitest';
import { ClockResponseSchema, ERROR_CODES, ErrorResponseSchema } from '../index.js';

describe('error contract', () => {
  it('gives every code an error status and a description', () => {
    for (const [code, { status, description }] of Object.entries(ERROR_CODES)) {
      expect(code).toMatch(/^[A-Z][A-Z_]+$/);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(description.length).toBeGreaterThan(10);
    }
  });

  it('describes the error envelope', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'No such address', details: {}, requestId: 'abc' } };
    expect(ErrorResponseSchema.parse(body)).toEqual(body);
    expect(ErrorResponseSchema.safeParse({ code: 'NOT_FOUND' }).success).toBe(false);
  });
});

describe('clock contract', () => {
  it('accepts a reading and refuses a malformed business date', () => {
    const reading = {
      serverTime: '2026-12-07T09:00:00.000Z',
      timeZone: 'Africa/Addis_Ababa',
      businessDate: '2026-12-07',
      ethiopianDate: { year: 2019, month: 3, day: 28 },
    };
    expect(ClockResponseSchema.parse(reading)).toEqual(reading);
    expect(ClockResponseSchema.safeParse({ ...reading, businessDate: '07/12/2026' }).success).toBe(false);
  });
});
