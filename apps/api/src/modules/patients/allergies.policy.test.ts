import { describe, expect, it } from 'vitest';
import { noKnownRefusal, statusAfterEntries } from './allergies.policy.js';

describe('allergy status policy (#160)', () => {
  it('is recorded while an entry remains, and not recorded (never "no known") when none does', () => {
    expect(statusAfterEntries(2)).toBe('recorded');
    expect(statusAfterEntries(1)).toBe('recorded');
    expect(statusAfterEntries(0)).toBe('not_recorded');
  });

  it('confirms no known allergies only for a patient without entries', () => {
    expect(noKnownRefusal('not_recorded')).toBeNull();
    expect(noKnownRefusal('no_known')).toBeNull();
    expect(noKnownRefusal('recorded')).toMatch(/entries/);
  });
});
