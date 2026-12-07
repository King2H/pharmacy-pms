import { describe, expect, it } from 'vitest';
import { defaultLocations } from './organization.policy.js';

describe('defaultLocations', () => {
  it('gives a new branch exactly one default location of each kind', () => {
    const locations = defaultLocations();
    expect(locations.map((l) => l.kind).sort()).toEqual(['quarantine', 'sellable', 'store']);
    expect(locations.every((l) => l.isDefault && l.nameEn && l.nameAm)).toBe(true);
  });
});
