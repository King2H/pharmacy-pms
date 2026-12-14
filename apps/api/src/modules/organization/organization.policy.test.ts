import { describe, expect, it } from 'vitest';
import { defaultLocations, openBusinessDate } from './organization.policy.js';

describe('defaultLocations', () => {
  it('gives a new branch exactly one default location of each kind', () => {
    const locations = defaultLocations();
    expect(locations.map((l) => l.kind).sort()).toEqual(['quarantine', 'sellable', 'store']);
    expect(locations.every((l) => l.isDefault && l.nameEn && l.nameAm)).toBe(true);
  });
});

describe('openBusinessDate', () => {
  it('dates a document today, or the day after the last closed day once today is closed', () => {
    expect(openBusinessDate('2026-12-14', null)).toBe('2026-12-14');
    expect(openBusinessDate('2026-12-14', '2026-12-13')).toBe('2026-12-14');
    expect(openBusinessDate('2026-12-14', '2026-12-14')).toBe('2026-12-15');
    // Across a year's end and onto a leap day.
    expect(openBusinessDate('2026-12-31', '2026-12-31')).toBe('2027-01-01');
    expect(openBusinessDate('2028-02-28', '2028-02-28')).toBe('2028-02-29');
  });
});
