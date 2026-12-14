import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PASSWORD, type Signed } from '../../tests/staff.js';
import { insertBranch } from '../organization/organization.repository.js';
import { setupInstallation } from '../organization/organization.service.js';
import { createFirstAdministrator } from './users.service.js';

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
let cashierRole: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  adminId = await addStaff(db, 'admin', { branchIds: [branchId], roles: ['administrator'] });
  admin = await signIn(app, 'admin');
  cashierRole = (await db.selectFrom('role').select('id').where('code', '=', 'cashier').executeTakeFirstOrThrow()).id;
});

const newUser = (overrides: object = {}) => ({
  username: 'selam',
  fullName: 'Selam Haile',
  roleIds: [cashierRole],
  branchIds: [branchId],
  ...overrides,
});

const openSessions = async (userId: string) =>
  (await db.selectFrom('session').select(['ended_reason']).where('user_id', '=', userId).execute()).map(
    (s) => s.ended_reason,
  );

describe('POST /users', () => {
  it('creates a user with a one-time password that must be changed at the first sign-in', async () => {
    const res = await as(app, admin, 'post', '/users').send(newUser());
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.user).toMatchObject({
      username: 'selam',
      fullName: 'Selam Haile',
      qualification: 'none',
      language: 'am',
      isActive: true,
      hasPin: false,
      mustChangePassword: true,
      lockedUntil: null,
      roleIds: [cashierRole],
      branchIds: [branchId],
    });
    const created = await db
      .selectFrom('app_user')
      .select('created_by')
      .where('username', '=', 'selam')
      .executeTakeFirst();
    expect(created?.created_by).toBe(adminId);

    const selam = await signIn(app, 'selam', res.body.temporaryPassword);
    expect(selam.body.user.mustChangePassword).toBe(true);
    expect((await as(app, selam, 'get', '/settings')).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('refuses a taken username (ALREADY_EXISTS)', async () => {
    const res = await as(app, admin, 'post', '/users').send(newUser({ username: 'admin' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'username' } });
  });

  it('refuses unknown roles and branches, and a pharmacist without a licence', async () => {
    const unknown = randomUUID();
    const res = await as(app, admin, 'post', '/users').send(newUser({ roleIds: [unknown] }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toEqual(['body', 'roleIds', 0]);
    expect((await as(app, admin, 'post', '/users').send(newUser({ branchIds: [unknown] }))).status).toBe(400);
    expect((await as(app, admin, 'post', '/users').send(newUser({ qualification: 'pharmacist' }))).status).toBe(400);
    expect(await db.selectFrom('app_user').select('id').where('username', '=', 'selam').execute()).toEqual([]);
  });

  it('records the licence of a qualified user', async () => {
    const res = await as(app, admin, 'post', '/users').send(
      newUser({ qualification: 'pharmacist', professionalLicenceNo: 'EFDA-1234' }),
    );
    expect(res.body.user).toMatchObject({ qualification: 'pharmacist', professionalLicenceNo: 'EFDA-1234' });
  });
});

describe('PATCH /users/{id}', () => {
  it('changes roles, effective at the next request', async () => {
    const userId = await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'] });
    const abel = await signIn(app, 'abel');
    expect(abel.body.permissions).toContain('pos.sell');
    const auditor = (await db.selectFrom('role').select('id').where('code', '=', 'auditor').executeTakeFirstOrThrow())
      .id;

    const res = await as(app, admin, 'patch', `/users/${userId}`).send({ roleIds: [auditor] });
    expect(res.status).toBe(200);
    expect(res.body.roleIds).toEqual([auditor]);
    const session = await as(app, abel, 'get', '/auth/session');
    expect(session.body.permissions).not.toContain('pos.sell');
    expect(session.body.permissions).toContain('audit.view');
  });

  it('gives clinical permissions only once the qualification is recorded', async () => {
    const userId = await addStaff(db, 'hana', { branchIds: [branchId], roles: ['pharmacist'] });
    const hana = await signIn(app, 'hana');
    expect(hana.body.permissions).not.toContain('rx.dispense');
    // A qualification needs a licence, given now or already on record.
    expect((await as(app, admin, 'patch', `/users/${userId}`).send({ qualification: 'pharmacist' })).status).toBe(400);
    await as(app, admin, 'patch', `/users/${userId}`)
      .send({ qualification: 'pharmacist', professionalLicenceNo: 'EFDA-77' })
      .expect(200);
    expect((await as(app, hana, 'get', '/auth/session')).body.permissions).toContain('rx.dispense');
  });

  it('deactivating ends every session of the user, who can no longer sign in', async () => {
    const userId = await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'] });
    const abel = await signIn(app, 'abel');
    await as(app, admin, 'patch', `/users/${userId}`).send({ isActive: false }).expect(200);
    expect(await openSessions(userId)).toEqual(['deactivated']);
    expect((await as(app, abel, 'get', '/auth/session')).status).toBe(401);
    const res = await request(app).post('/api/v1/auth/login').send({ username: 'abel', password: STAFF_PASSWORD });
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('removing a branch ends the sessions at that branch only', async () => {
    const { id: second } = await insertBranch(db, {
      code: 'B02',
      nameEn: 'Second',
      nameAm: 'ሁለተኛ',
      timeZone: 'Africa/Addis_Ababa',
    });
    const userId = await addStaff(db, 'abel', { branchIds: [branchId, second], roles: ['cashier'] });
    await request(app)
      .post('/api/v1/auth/login')
      .send({ username: 'abel', password: STAFF_PASSWORD, branchCode: 'B01' });
    await request(app)
      .post('/api/v1/auth/login')
      .send({ username: 'abel', password: STAFF_PASSWORD, branchCode: 'B02' });

    await as(app, admin, 'patch', `/users/${userId}`)
      .send({ branchIds: [second] })
      .expect(200);
    const sessions = await db
      .selectFrom('session')
      .select(['branch_id', 'ended_reason'])
      .where('user_id', '=', userId)
      .execute();
    expect(sessions).toEqual(
      expect.arrayContaining([
        { branch_id: branchId, ended_reason: 'access_changed' },
        { branch_id: second, ended_reason: null },
      ]),
    );
  });

  it('refuses to deactivate or strip the last administrator (LAST_ADMINISTRATOR)', async () => {
    const deactivate = await as(app, admin, 'patch', `/users/${adminId}`).send({ isActive: false });
    expect(deactivate.status).toBe(409);
    expect(deactivate.body.error.code).toBe('LAST_ADMINISTRATOR');
    const strip = await as(app, admin, 'patch', `/users/${adminId}`).send({ roleIds: [cashierRole] });
    expect(strip.body.error.code).toBe('LAST_ADMINISTRATOR');
    expect(await openSessions(adminId)).toEqual([null]);
  });

  it('answers NOT_FOUND for no such user', async () => {
    expect((await as(app, admin, 'patch', `/users/${randomUUID()}`).send({ fullName: 'X Y' })).status).toBe(404);
  });
});

describe('GET /users', () => {
  it('lists users with roles, branches and lockout state', async () => {
    const userId = await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'], pin: true });
    await db
      .updateTable('app_user')
      .set({ locked_until: new Date(Date.now() + 60_000) })
      .where('id', '=', userId)
      .execute();
    const res = await as(app, admin, 'get', '/users');
    expect(res.status).toBe(200);
    expect(res.body.map((u: { username: string }) => u.username)).toEqual(['abel', 'admin']);
    expect(res.body[0]).toMatchObject({ hasPin: true, roleIds: [cashierRole], branchIds: [branchId] });
    expect(res.body[0].lockedUntil).not.toBeNull();
    expect(res.body[1].lockedUntil).toBeNull();
  });

  it('finds users by every word typed, in the username or full name', async () => {
    // Full names are '<username> Bekele'.
    await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'] });
    await addStaff(db, 'tigist', { branchIds: [branchId], roles: ['cashier'] });
    const names = async (search: string) =>
      (await as(app, admin, 'get', `/users?search=${encodeURIComponent(search)}`)).body.map(
        (u: { username: string }) => u.username,
      );
    expect(await names('bek')).toEqual(['abel', 'admin', 'tigist']);
    expect(await names('ab')).toEqual(['abel']);
    expect(await names('bekele ti')).toEqual(['tigist']);
    expect(await names('TIG')).toEqual(['tigist']);
    expect(await names('100%')).toEqual([]);
    expect(await names('  ')).toEqual(['abel', 'admin', 'tigist']);
    const first = await as(app, admin, 'get', '/users?search=bek&limit=2');
    expect(first.body.map((u: { username: string }) => u.username)).toEqual(['abel', 'admin']);
  });
});

describe('POST /users/{id}/reset-password', () => {
  it('replaces the password, clears the lockout and ends the sessions', async () => {
    const userId = await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'] });
    await signIn(app, 'abel');
    await db
      .updateTable('app_user')
      .set({ locked_until: new Date(Date.now() + 60_000), failed_attempts: 3 })
      .where('id', '=', userId)
      .execute();

    const res = await as(app, admin, 'post', `/users/${userId}/reset-password`).send({});
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.user).toMatchObject({ mustChangePassword: true, lockedUntil: null });
    expect(await openSessions(userId)).toEqual(['password_changed']);

    const old = await request(app).post('/api/v1/auth/login').send({ username: 'abel', password: STAFF_PASSWORD });
    expect(old.status).toBe(401);
    const fresh = await signIn(app, 'abel', res.body.temporaryPassword);
    expect(fresh.body.user.mustChangePassword).toBe(true);
  });

  it('answers NOT_FOUND for no such user', async () => {
    expect((await as(app, admin, 'post', `/users/${randomUUID()}/reset-password`).send({})).status).toBe(404);
  });
});

describe('createFirstAdministrator', () => {
  it('gives the first user the Administrator role', async () => {
    await resetBusinessData(owner);
    await setupInstallation(db, setupRequest());
    const first = await createFirstAdministrator(db, { username: 'founder', fullName: 'First Admin' });
    const roles = await db
      .selectFrom('user_role')
      .innerJoin('role', 'role.id', 'user_role.role_id')
      .select('role.code')
      .where('user_role.user_id', '=', first.userId)
      .execute();
    expect(roles).toEqual([{ code: 'administrator' }]);
  });
});
