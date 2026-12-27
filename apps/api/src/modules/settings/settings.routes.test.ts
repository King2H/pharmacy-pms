import { SETTING_KEYS } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest, useInstalledSettings } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { insertBranch } from '../organization/organization.repository.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let admin: Signed;
let adminId: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  adminId = await addStaff(db, 'admin', { branchIds: [branchId], roles: ['administrator'] });
  admin = await signIn(app, 'admin');
  await useInstalledSettings(owner);
});

describe('GET /settings', () => {
  it("answers the values in force at the session's branch, each level's own values and the definitions", async () => {
    const res = await as(app, admin, 'get', '/settings');
    expect(res.status).toBe(200);
    expect(res.body.effective['pos.counter_mode']).toBe('single_step');
    expect(res.body.organization).toEqual({});
    expect(res.body.branch).toEqual({});
    expect(res.body.definitions.map((d: { key: string }) => d.key)).toEqual(SETTING_KEYS);
    expect(res.body.definitions).toContainEqual(
      expect.objectContaining({ key: 'security.idle_lock_minutes', default: 5, branchOverride: true }),
    );
  });
});

describe('PUT /settings/{key}', () => {
  it('sets the organization value, recording who changed it', async () => {
    const res = await as(app, admin, 'put', '/settings/expiry.near_expiry_days').send({
      scope: 'organization',
      value: [120, 60],
    });
    expect(res.status).toBe(200);
    expect(res.body.effective['expiry.near_expiry_days']).toEqual([120, 60]);
    expect(res.body.organization).toEqual({ 'expiry.near_expiry_days': [120, 60] });
    const row = await db.selectFrom('setting').select(['branch_id', 'updated_by']).executeTakeFirstOrThrow();
    expect(row).toEqual({ branch_id: null, updated_by: adminId });
  });

  it("sets a branch value for the session's branch only, overriding the organization's", async () => {
    const { id: other } = await insertBranch(db, {
      code: 'B02',
      nameEn: 'Second',
      nameAm: 'ሁለተኛ',
      timeZone: 'Africa/Addis_Ababa',
    });
    await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'organization', value: 'two_step' });
    const res = await as(app, admin, 'put', '/settings/pos.counter_mode').send({
      scope: 'branch',
      value: 'single_step',
      branchId: other, // ignored: the branch is the session's
    });
    expect(res.status).toBe(200);
    expect(res.body.effective['pos.counter_mode']).toBe('single_step');
    expect(res.body.branch).toEqual({ 'pos.counter_mode': 'single_step' });
    const rows = await db.selectFrom('setting').select('branch_id').where('branch_id', 'is not', null).execute();
    expect(rows).toEqual([{ branch_id: branchId }]);
  });

  it('refuses a value that does not fit, an organization-only key at a branch, and an unknown key', async () => {
    const bad = await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'organization', value: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.issues[0].path[0]).toBe('value');
    const orgOnly = await as(app, admin, 'put', '/settings/ui.default_language').send({ scope: 'branch', value: 'en' });
    expect(orgOnly.status).toBe(400);
    expect((await as(app, admin, 'put', '/settings/no.such').send({ scope: 'organization', value: 1 })).status).toBe(
      400,
    );
    expect(await db.selectFrom('setting').select('key').execute()).toEqual([]);
  });

  it('accepts null as a value', async () => {
    const res = await as(app, admin, 'put', '/settings/security.idle_lock_minutes').send({
      scope: 'organization',
      value: null,
    });
    expect(res.body.effective['security.idle_lock_minutes']).toBeNull();
  });
});

describe('DELETE /settings/{key}', () => {
  it('removes a value at the given scope, so the next level applies again', async () => {
    await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'organization', value: 'two_step' });
    await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'branch', value: 'single_step' });

    const branch = await as(app, admin, 'delete', '/settings/pos.counter_mode?scope=branch');
    expect(branch.status).toBe(200);
    expect(branch.body.effective['pos.counter_mode']).toBe('two_step');
    const organization = await as(app, admin, 'delete', '/settings/pos.counter_mode?scope=organization');
    expect(organization.body.effective['pos.counter_mode']).toBe('single_step');
    expect((await as(app, admin, 'delete', '/settings/pos.counter_mode')).status).toBe(400);
  });
});
