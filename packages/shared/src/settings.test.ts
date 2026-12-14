import { describe, expect, it } from 'vitest';
import { defaultSettings, isSettingKey, parseSettingValue, SETTING_KEYS, SETTINGS } from './settings.js';

describe('settings registry', () => {
  it('has keys the database accepts and defaults that pass their own schema', () => {
    for (const key of SETTING_KEYS) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
      expect(parseSettingValue(key, SETTINGS[key].default).success).toBe(true);
    }
  });

  it('gives every default', () => {
    expect(defaultSettings()).toEqual({
      'expiry.near_expiry_days': [180, 90, 30],
      'expiry.sale_block_days': null,
      'payables.withholding_enabled': false,
      'payables.withholding_rate_percent': '3',
      'payables.withholding_threshold': '20000',
      'pos.allow_below_cost': false,
      'pos.counter_mode': 'single_step',
      'pos.cash_rounding': null,
      'pos.held_sale_days': 1,
      'pos.receipt_width': '80',
      'pos.void_approval_above': null,
      'pricing.markup_cap_mode': 'warn',
      'pricing.review_cost_change_percent': 5,
      'purchasing.bonus_dilutes_cost': true,
      'purchasing.cost_change_warn_percent': 20,
      'rx.controlled_validity_days': 7,
      'rx.validity_days': 30,
      'security.idle_lock_minutes': 5,
      'shift.variance_note_threshold': '0',
      'tax.vat_rate_percent': '15',
      'ui.default_language': 'am',
    });
  });

  it('knows its keys', () => {
    expect(isSettingKey('pos.counter_mode')).toBe(true);
    expect(isSettingKey('pos.unknown')).toBe(false);
    expect(isSettingKey('constructor')).toBe(false);
  });
});

describe('parseSettingValue', () => {
  it('accepts values that fit the schema', () => {
    expect(parseSettingValue('expiry.near_expiry_days', [365, 60]).data).toEqual([365, 60]);
    expect(parseSettingValue('expiry.sale_block_days', 30).data).toBe(30);
    expect(parseSettingValue('pos.cash_rounding', '0.50').data).toBe('0.50');
    expect(parseSettingValue('payables.withholding_rate_percent', '2.5').data).toBe('2.5');
  });

  it('refuses values that do not', () => {
    expect(parseSettingValue('expiry.near_expiry_days', [30, 90]).error?.issues[0]?.message).toMatch(
      'longest to the shortest',
    );
    expect(parseSettingValue('expiry.near_expiry_days', [90, 90]).success).toBe(false);
    expect(parseSettingValue('expiry.near_expiry_days', []).success).toBe(false);
    expect(parseSettingValue('expiry.near_expiry_days', [0]).success).toBe(false);
    expect(parseSettingValue('expiry.sale_block_days', 1.5).success).toBe(false);
    expect(parseSettingValue('pos.counter_mode', 'three_step').success).toBe(false);
    expect(parseSettingValue('pos.cash_rounding', 0.5).success).toBe(false);
    expect(parseSettingValue('ui.default_language', 'fr').success).toBe(false);
    expect(parseSettingValue('payables.withholding_rate_percent', '0').success).toBe(false);
    expect(parseSettingValue('payables.withholding_rate_percent', '100').success).toBe(false);
    expect(parseSettingValue('payables.withholding_threshold', '-1').success).toBe(false);
  });
});
