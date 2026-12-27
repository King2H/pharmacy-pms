import { defaultSettings } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../audit/audit.service.js';
import { openTestDatabases, resetBusinessData, setupRequest, useInstalledSettings } from '../../tests/fixtures.js';
import { setupInstallation } from '../organization/organization.service.js';
import { clearSetting, readSetting, readSettings, writeSetting } from './settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 2 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let branchId: string;
beforeEach(async () => {
  await resetBusinessData(owner);
  await useInstalledSettings(owner);
  branchId = (await setupInstallation(db, setupRequest())).branch.id;
});

const storedRows = () => db.selectFrom('setting').select(['key', 'branch_id', 'value']).execute();

describe('settings', () => {
  it('start at their defaults on a fresh installation', async () => {
    expect(await readSettings(db, null)).toEqual(defaultSettings());
    expect(await readSettings(db, branchId)).toEqual(defaultSettings());
  });

  it("store the organization's value, which branches inherit until they set their own", async () => {
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', value: 'two_step', branchId: null });
    expect(await readSetting(db, 'pos.counter_mode', branchId)).toBe('two_step');

    const atBranch = await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'pos.counter_mode',
      value: 'single_step',
      branchId,
    });
    expect(atBranch['pos.counter_mode']).toBe('single_step');
    expect(await readSetting(db, 'pos.counter_mode', null)).toBe('two_step');

    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', value: 'two_step', branchId });
    expect(await storedRows()).toHaveLength(2); // the branch's value was replaced, not added

    await clearSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', branchId });
    expect(await readSetting(db, 'pos.counter_mode', branchId)).toBe('two_step');
    await clearSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', branchId: null });
    expect(await readSetting(db, 'pos.counter_mode', branchId)).toBe('single_step');
    expect(await storedRows()).toEqual([]);
  });

  it('reject values that fail their schema, and store nothing', async () => {
    await expect(
      writeSetting(db, { actor: SYSTEM_ACTOR, key: 'expiry.near_expiry_days', value: [30, 90], branchId: null }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    await expect(
      writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: 0.5, branchId: null }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      writeSetting(db, { actor: SYSTEM_ACTOR, key: 'ui.default_language', value: 'en', branchId }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(await storedRows()).toEqual([]);
  });

  it('answer NOT_FOUND for an unknown key or branch', async () => {
    await expect(
      writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.colour', value: 'red', branchId: null }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const nowhere = '01900000-0000-7000-8000-000000000000';
    await expect(
      writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', value: 'two_step', branchId: nowhere }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', details: { branchId: nowhere } });
    await expect(
      clearSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.counter_mode', branchId: nowhere }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('let a branch turn off what the organization turned on, with a null value', async () => {
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: '1.00', branchId: null });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: null, branchId });
    expect(await readSetting(db, 'pos.cash_rounding', branchId)).toBeNull();
    expect(await readSetting(db, 'pos.cash_rounding', null)).toBe('1.00');
  });

  it('keep JSON values exactly as written', async () => {
    await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'expiry.near_expiry_days',
      value: [365, 120, 7],
      branchId: null,
    });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: '0.50', branchId });
    expect(await storedRows()).toEqual(
      expect.arrayContaining([
        { key: 'expiry.near_expiry_days', branch_id: null, value: [365, 120, 7] },
        { key: 'pos.cash_rounding', branch_id: branchId, value: '0.50' },
      ]),
    );
  });
});
