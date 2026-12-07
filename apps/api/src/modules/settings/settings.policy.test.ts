import { defaultSettings } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { checkSettingWrite, resolveSettings } from './settings.policy.js';

const B1 = 'branch-1';
const B2 = 'branch-2';

describe('resolveSettings', () => {
  it('uses the defaults when nothing is stored', () => {
    expect(resolveSettings([], null)).toEqual(defaultSettings());
    expect(resolveSettings([], B1)).toEqual(defaultSettings());
  });

  it("takes a branch's own value over the organization's, only where the key allows it", () => {
    const rows = [
      { key: 'pos.counter_mode', branchId: null, value: 'two_step' },
      { key: 'pos.counter_mode', branchId: B1, value: 'single_step' },
      { key: 'ui.default_language', branchId: null, value: 'en' },
      { key: 'ui.default_language', branchId: B1, value: 'am' }, // not overridable: ignored
      { key: 'pos.cash_rounding', branchId: B2, value: '1.00' }, // another branch: ignored
      { key: 'retired.key', branchId: null, value: 1 }, // no longer in the registry: ignored
    ];
    expect(resolveSettings(rows, B1)).toMatchObject({
      'pos.counter_mode': 'single_step',
      'ui.default_language': 'en',
      'pos.cash_rounding': null,
    });
    expect(resolveSettings(rows, null)).toMatchObject({ 'pos.counter_mode': 'two_step' });
  });

  it('fails loudly on a stored value that no longer fits its schema', () => {
    expect(() => resolveSettings([{ key: 'pos.counter_mode', branchId: null, value: 'three_step' }], null)).toThrow(
      'no longer fits its schema',
    );
  });
});

describe('checkSettingWrite', () => {
  it('passes a valid value through', () => {
    expect(checkSettingWrite('expiry.near_expiry_days', [120, 60], null)).toEqual({
      key: 'expiry.near_expiry_days',
      value: [120, 60],
    });
  });

  it('refuses unknown keys, branch values for organization keys, and values that fail the schema', () => {
    expect(() => checkSettingWrite('pos.colour', 'red', null)).toThrow(NotFoundError);
    expect(() => checkSettingWrite('ui.default_language', 'en', B1)).toThrow(ValidationError);
    try {
      checkSettingWrite('expiry.near_expiry_days', [30, 'x'], null);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).details.issues).toEqual([
        expect.objectContaining({ path: ['value', 1], code: 'invalid_type' }),
      ]);
    }
  });
});
