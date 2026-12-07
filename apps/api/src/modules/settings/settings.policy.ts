import {
  defaultSettings,
  isSettingKey,
  parseSettingValue,
  SETTINGS,
  type SettingKey,
  type SettingValue,
  type SettingValues,
} from '@pms/shared';
import { NotFoundError, ValidationError } from '../../lib/errors.js';

export interface StoredSetting {
  key: string;
  /** null: the organization's value. */
  branchId: string | null;
  value: unknown;
}

function storedValue(row: StoredSetting): unknown {
  const key = row.key as SettingKey;
  const parsed = parseSettingValue(key, row.value);
  if (!parsed.success) {
    // Only a migration that forgot to convert stored values gets here: fail loudly rather than guess.
    throw new Error(`The stored value of setting "${row.key}" no longer fits its schema`);
  }
  return parsed.data;
}

/**
 * Pure: the settings in force for a branch (or for the organization when `branchId` is null). A branch's
 * own value wins where the key allows one, then the organization's, then the default. Rows for keys that no
 * longer exist are ignored.
 */
export function resolveSettings(rows: readonly StoredSetting[], branchId: string | null): SettingValues {
  const values: Record<string, unknown> = defaultSettings();
  const known = rows.filter((r) => isSettingKey(r.key));
  for (const row of known.filter((r) => r.branchId === null)) values[row.key] = storedValue(row);
  if (branchId !== null) {
    for (const row of known.filter((r) => r.branchId === branchId && SETTINGS[r.key as SettingKey].branchOverride)) {
      values[row.key] = storedValue(row);
    }
  }
  return values as SettingValues;
}

/**
 * Pure: checks that a setting can be changed at this scope. Unknown key: NOT_FOUND. A branch value for a key
 * that belongs to the organization alone: VALIDATION_FAILED.
 */
export function checkSettingKey(key: string, branchId: string | null): SettingKey {
  if (!isSettingKey(key)) throw new NotFoundError(`No such setting: ${key}`, { key });
  if (branchId !== null && !SETTINGS[key].branchOverride) {
    throw new ValidationError(`Setting ${key} applies to the whole organization; a branch cannot change it`, {
      issues: [{ path: ['branchId'], message: 'This setting has no branch value', code: 'custom' }],
    });
  }
  return key;
}

/** Pure: checks a value before it is stored, as `checkSettingKey`, then against the key's schema (VALIDATION_FAILED). */
export function checkSettingWrite(
  key: string,
  value: unknown,
  branchId: string | null,
): { key: SettingKey; value: SettingValue<SettingKey> } {
  const settingKey = checkSettingKey(key, branchId);
  const parsed = parseSettingValue(settingKey, value);
  if (!parsed.success) {
    throw new ValidationError(`Not a valid value for setting ${key}`, {
      issues: parsed.error.issues.map((i) => ({ path: ['value', ...i.path], message: i.message, code: i.code })),
    });
  }
  return { key: settingKey, value: parsed.data };
}
