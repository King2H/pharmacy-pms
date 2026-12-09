import {
  isSettingKey,
  SETTING_KEYS,
  SETTINGS,
  type SettingKey,
  type SettingsResponse,
  type SettingValue,
  type SettingValues,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { findBranch } from '../organization/organization.repository.js';
import { checkSettingKey, checkSettingWrite, resolveSettings } from './settings.policy.js';
import { deleteSetting, findSettingRows, upsertSetting } from './settings.repository.js';

/** Use case: every setting in force for a branch, or for the organization when `branchId` is null. */
export async function readSettings(db: Queryable, branchId: string | null): Promise<SettingValues> {
  return resolveSettings(await findSettingRows(db, branchId), branchId);
}

/** One setting in force; services call this inside their own transaction when a rule depends on it. */
export async function readSetting<K extends SettingKey>(
  db: Queryable,
  key: K,
  branchId: string | null,
): Promise<SettingValue<K>> {
  return (await readSettings(db, branchId))[key];
}

async function assertBranch(db: Queryable, branchId: string | null): Promise<void> {
  if (branchId !== null && !(await findBranch(db, branchId))) {
    throw new NotFoundError('No such branch', { branchId });
  }
}

/**
 * Use case: change a setting for the organization (`branchId` null) or for one branch. The value is checked
 * against the key's schema first; nothing is stored if it fails. `actorId`: the signed-in user making the change. Answers the settings now in force there.
 */
export async function writeSetting(
  db: Queryable,
  input: { key: string; value: unknown; branchId: string | null; actorId?: string | null },
): Promise<SettingValues> {
  const checked = checkSettingWrite(input.key, input.value, input.branchId);
  await assertBranch(db, input.branchId);
  await upsertSetting(db, { key: checked.key, branchId: input.branchId, value: checked.value }, input.actorId ?? null);
  return readSettings(db, input.branchId);
}

/** Use case: remove a value, so the branch falls back to the organization's and the organization to the default. */
export async function clearSetting(
  db: Queryable,
  input: { key: string; branchId: string | null },
): Promise<SettingValues> {
  const key = checkSettingKey(input.key, input.branchId);
  await assertBranch(db, input.branchId);
  await deleteSetting(db, key, input.branchId);
  return readSettings(db, input.branchId);
}

/** Use case: what applies at a branch, each level's own values, and what each key means (`GET /settings`). */
export async function describeSettings(db: Queryable, branchId: string): Promise<SettingsResponse> {
  const rows = (await findSettingRows(db, branchId)).filter((row) => isSettingKey(row.key));
  const own = (branch: string | null) =>
    Object.fromEntries(rows.filter((row) => row.branchId === branch).map((row) => [row.key, row.value]));
  return {
    effective: resolveSettings(rows, branchId),
    organization: own(null),
    branch: own(branchId),
    definitions: SETTING_KEYS.map((key) => ({
      key,
      description: SETTINGS[key].description,
      default: SETTINGS[key].default,
      branchOverride: SETTINGS[key].branchOverride,
    })),
  };
}
