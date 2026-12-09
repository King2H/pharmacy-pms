import { DEFAULT_ROLES, effectivePermissions, PERMISSION_CODES, PERMISSIONS } from '@pms/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../audit/audit.service.js';
import { createApp } from '../../app.js';
import {
  authorizationSeed,
  openTestDatabases,
  pgErrorCode,
  resetBusinessData,
  setupRequest,
} from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { lockAccessChanges } from './access.repository.js';
import { updateRole } from './access.service.js';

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
});

const roleId = async (code: string) =>
  (await db.selectFrom('role').select('id').where('code', '=', code).executeTakeFirstOrThrow()).id;

describe('migration 0004 seed', () => {
  it('seeds exactly the permission registry', async () => {
    const rows = await db.selectFrom('permission').select(['code', 'description']).execute();
    expect(Object.fromEntries(rows.map((r) => [r.code, r.description]))).toEqual(
      Object.fromEntries(PERMISSION_CODES.map((code) => [code, PERMISSIONS[code].description])),
    );
  });

  it('seeds the default roles of the registry', () => {
    expect(authorizationSeed.ROLES.map((r) => ({ ...r, permissions: [...r.permissions].sort() }))).toEqual(
      DEFAULT_ROLES.map((r) => ({ ...r, permissions: [...r.permissions].sort() })),
    );
  });

  it('keeps the permission table read-only and roles undeletable for the API', async () => {
    expect(await pgErrorCode(db.insertInto('permission').values({ code: 'x.y', description: 'x' }).execute())).toBe(
      '42501',
    );
    expect(await pgErrorCode(db.deleteFrom('role').where('code', '=', 'cashier').execute())).toBe('42501');
  });
});

describe('session permissions', () => {
  it('lists what the roles grant, less clinical permissions the qualification does not allow', async () => {
    await addStaff(db, 'tech', { branchIds: [branchId], roles: ['pharmacist'] });
    await addStaff(db, 'pharm', { branchIds: [branchId], roles: ['pharmacist'], qualification: 'pharmacist' });
    const pharmacistRole = DEFAULT_ROLES.find((r) => r.code === 'pharmacist')?.permissions ?? [];

    const tech = await signIn(app, 'tech');
    expect(tech.body.permissions).toEqual(effectivePermissions(pharmacistRole, 'none'));
    expect(tech.body.permissions).not.toContain('rx.dispense');
    const pharm = await signIn(app, 'pharm');
    expect(pharm.body.permissions).toContain('rx.dispense');
    expect(pharm.body.permissions).toContain('rx.controlled');
  });

  it('ignores inactive roles, and applies role changes at the next request', async () => {
    const res = await as(app, admin, 'patch', `/roles/${await roleId('administrator')}`).send({
      permissions: ['users.manage', 'roles.manage', 'audit.view'],
    });
    expect(res.status).toBe(200);
    const session = await as(app, admin, 'get', '/auth/session');
    expect(session.body.permissions).toEqual(['audit.view', 'users.manage', 'roles.manage']);
    expect((await as(app, admin, 'get', '/settings')).body.error.code).toBe('FORBIDDEN');
  });
});

describe('GET /permissions', () => {
  it('describes each permission with its group and the qualification it needs', async () => {
    const res = await as(app, admin, 'get', '/permissions');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(PERMISSION_CODES.length);
    expect(res.body).toContainEqual({
      code: 'rx.controlled',
      group: 'clinical',
      description: PERMISSIONS['rx.controlled'].description,
      qualifications: ['pharmacist'],
    });
  });
});

describe('roles', () => {
  it('lists the seeded roles with their permissions', async () => {
    const res = await as(app, admin, 'get', '/roles');
    expect(res.status).toBe(200);
    expect(res.body.map((r: { code: string }) => r.code)).toEqual(DEFAULT_ROLES.map((r) => r.code).sort());
    const owner = res.body.find((r: { code: string }) => r.code === 'owner');
    expect(owner.permissions).toHaveLength(PERMISSION_CODES.length);
  });

  it('creates a role; a duplicate code answers ALREADY_EXISTS', async () => {
    const body = {
      code: 'night_cashier',
      nameEn: 'Night cashier',
      nameAm: 'የሌሊት ገንዘብ ተቀባይ',
      permissions: ['pos.sell'],
    };
    const res = await as(app, admin, 'post', '/roles').send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...body, isActive: true });
    const stored = await db
      .selectFrom('role')
      .select('created_by')
      .where('code', '=', 'night_cashier')
      .executeTakeFirst();
    expect(stored?.created_by).toBe(adminId);

    const again = await as(app, admin, 'post', '/roles').send(body);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'code' } });
  });

  it('refuses unknown permission codes and duplicates', async () => {
    const res = await as(app, admin, 'post', '/roles').send({
      code: 'odd',
      nameEn: 'Odd',
      nameAm: 'ሌላ',
      permissions: ['pos.sell', 'pos.sell', 'pos.fly'],
    });
    expect(res.status).toBe(400);
  });

  it('renames, changes permissions and deactivates; never deletes', async () => {
    const id = await roleId('cashier');
    const res = await as(app, admin, 'patch', `/roles/${id}`).send({
      nameEn: 'Till operator',
      isActive: false,
      permissions: ['pos.sell'],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      code: 'cashier',
      nameEn: 'Till operator',
      isActive: false,
      permissions: ['pos.sell'],
    });
    expect((await as(app, admin, 'patch', `/roles/${crypto.randomUUID()}`).send({ isActive: true })).status).toBe(404);
  });

  it('refuses to leave nobody able to manage users and roles (LAST_ADMINISTRATOR)', async () => {
    const id = await roleId('administrator');
    const deactivate = await as(app, admin, 'patch', `/roles/${id}`).send({ isActive: false });
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.error.code).toBe('LAST_ADMINISTRATOR');
    const strip = await as(app, admin, 'patch', `/roles/${id}`).send({ permissions: ['users.manage'] });
    expect(strip.body.error.code).toBe('LAST_ADMINISTRATOR');
    // Nothing changed.
    expect((await as(app, admin, 'get', '/auth/session')).body.permissions).toContain('roles.manage');

    // With a second administrator (through another role), the change is allowed.
    await addStaff(db, 'owner1', { branchIds: [branchId], roles: ['owner'] });
    expect((await as(app, admin, 'patch', `/roles/${id}`).send({ isActive: false })).status).toBe(200);
  });

  it('does not count an inactive user as an administrator', async () => {
    const otherId = await addStaff(db, 'owner1', { branchIds: [branchId], roles: ['owner'] });
    await db.updateTable('app_user').set({ is_active: false }).where('id', '=', otherId).execute();
    const res = await as(app, admin, 'patch', `/roles/${await roleId('administrator')}`).send({ isActive: false });
    expect(res.body.error.code).toBe('LAST_ADMINISTRATOR');
  });

  it('serializes concurrent changes, so two cannot each remove the other administrator', async () => {
    await addStaff(db, 'owner1', { branchIds: [branchId], roles: ['owner'] });
    const adminRole = await roleId('administrator');
    // A first change holds the lock and has not committed yet when the second one starts.
    const { second } = await db.transaction().execute(async (tx) => {
      await lockAccessChanges(tx);
      await tx.updateTable('role').set({ is_active: false }).where('code', '=', 'owner').execute();
      const pending = updateRole(db, SYSTEM_ACTOR, adminRole, { isActive: false }).then(
        () => 'changed',
        (error: { code?: string }) => error.code,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { second: pending };
    });
    expect(await second).toBe('LAST_ADMINISTRATOR');
  });

  it('is refused to a user without roles.manage, whatever their role is called', async () => {
    await addStaff(db, 'boss', { branchIds: [branchId], permissions: ['users.manage'] });
    const boss = await signIn(app, 'boss');
    const res = await request(app).get('/api/v1/roles').set('Cookie', boss.cookie);
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'roles.manage' } });
  });
});
