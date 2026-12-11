import { describe, expect, it } from 'vitest';
import { quarantineLineProblem, quarantineReason } from './quarantine.policy.js';

const quarantine = { kind: 'quarantine' as const, isActive: true };

describe('quarantine policy', () => {
  it('takes stock only from an active Quarantine location, and only what is there', () => {
    expect(quarantineLineProblem({ location: quarantine, available: 10 }, 10)).toBeNull();
    expect(quarantineLineProblem(undefined, 1)?.field).toBe('lotId');
    expect(quarantineLineProblem({ location: { kind: 'sellable', isActive: true }, available: 10 }, 1)?.field).toBe(
      'locationId',
    );
    expect(quarantineLineProblem({ location: { ...quarantine, isActive: false }, available: 10 }, 1)?.field).toBe(
      'locationId',
    );
    expect(quarantineLineProblem({ location: quarantine, available: 3 }, 4)).toEqual({
      field: 'quantity',
      message: 'Only 3 base units of this lot are in this location',
    });
  });

  it('says why stock is held: the batch first, then the expiry', () => {
    const today = '2026-06-01';
    expect(quarantineReason({ expiryDate: '2026-01-31', batchStatus: 'recalled' }, today)).toBe('recalled');
    expect(quarantineReason({ expiryDate: '2027-01-31', batchStatus: 'blocked' }, today)).toBe('blocked');
    expect(quarantineReason({ expiryDate: '2026-05-31', batchStatus: 'ok' }, today)).toBe('expired');
    expect(quarantineReason({ expiryDate: '2026-06-01', batchStatus: 'ok' }, today)).toBe('held');
  });
});
