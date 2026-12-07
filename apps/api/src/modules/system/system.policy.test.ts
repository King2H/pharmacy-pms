import { describe, expect, it } from 'vitest';
import { clockReading } from './system.policy.js';

describe('clockReading', () => {
  it('counts the business day in the time zone, with its Ethiopian date', () => {
    expect(clockReading(new Date('2026-12-06T21:30:00Z'), 'Africa/Addis_Ababa')).toEqual({
      serverTime: '2026-12-06T21:30:00.000Z',
      timeZone: 'Africa/Addis_Ababa',
      businessDate: '2026-12-07',
      ethiopianDate: { year: 2019, month: 3, day: 28 },
    });
  });
});
