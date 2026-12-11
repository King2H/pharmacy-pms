import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PASSWORD, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { CLIENT_LIMIT } from '../auth/auth.policy.js';
import { setupInstallation } from '../organization/organization.service.js';
import { verifyAuditChain } from './audit.service.js';

/** The security events of FR-AUD-1, recorded through the API, and how the trail is read. */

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
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({
    db,
    auth: {
      idleTimeoutMinutes: 480,
      absoluteTimeoutHours: 12,
      cookieSecure: true,
      limiter: new AttemptLimiter(CLIENT_LIMIT),
    },
  });
  adminId = await addStaff(db, 'admin', { branchIds: [branchId], roles: ['administrator'], pin: true });
  admin = await signIn(app, 'admin');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** The events written since the test began, oldest first, as stored. */
const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'user_id', 'branch_id', 'entity_type', 'entity_id', 'data', 'ip'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const login = (username: string, password: string) =>
  request(app).post('/api/v1/auth/login').send({ username, password });

describe('security events', () => {
  it('records a sign-in, with the user, branch and IP', async () => {
    await signIn(app, 'admin');
    expect(await recorded()).toEqual([
      {
        action: 'auth.login',
        user_id: adminId,
        branch_id: branchId,
        entity_type: 'user',
        entity_id: adminId,
        data: {},
        ip: expect.stringMatching(/127\.0\.0\.1/),
      },
    ]);
  });

  it('records failed sign-ins without saying more than the client was told, and never the password', async () => {
    await login('admin', 'wrong password!');
    await login('ghost', 'any password at all');
    const events = await recorded();
    expect(events.map((e) => [e.action, e.user_id, e.entity_id, e.data])).toEqual([
      ['auth.login_failed', null, adminId, { username: 'admin', reason: 'invalid_credentials' }],
      ['auth.login_failed', null, null, { username: 'ghost', reason: 'invalid_credentials' }],
    ]);
    expect(JSON.stringify(events)).not.toContain('wrong password');
  });

  it('records a refused sign-in of a locked account', async () => {
    await db
      .updateTable('app_user')
      .set({ locked_until: new Date(Date.now() + 60_000) })
      .where('id', '=', adminId)
      .execute();
    await login('admin', STAFF_PASSWORD);
    expect((await recorded()).map((e) => e.data)).toEqual([{ username: 'admin', reason: 'account_locked' }]);
  });

  it('records PIN switches, refused or not, and logouts', async () => {
    const otherId = await addStaff(db, 'abel', { branchIds: [branchId], roles: ['cashier'], pin: true });
    await as(app, admin, 'post', '/auth/switch').send({ username: 'abel', pin: '0000' });
    const switched = await as(app, admin, 'post', '/auth/switch').send({ username: 'abel', pin: STAFF_PIN });
    const abel = { cookie: switched.headers['set-cookie'][0].split(';')[0], csrf: switched.body.csrfToken, body: {} };
    await as(app, abel, 'post', '/auth/logout');
    expect((await recorded()).map((e) => [e.action, e.user_id, e.entity_id])).toEqual([
      ['auth.switch_failed', adminId, otherId],
      ['auth.switch', otherId, otherId],
      ['auth.logout', otherId, otherId],
    ]);
  });

  it('records password and PIN changes, and wrong confirmations', async () => {
    await as(app, admin, 'post', '/auth/pin').send({ password: 'not my password', pin: '9876' });
    await as(app, admin, 'post', '/auth/pin').send({ password: STAFF_PASSWORD, pin: '9876' });
    await as(app, admin, 'post', '/auth/password').send({
      currentPassword: STAFF_PASSWORD,
      newPassword: 'a new long password',
    });
    expect((await recorded()).map((e) => e.action)).toEqual([
      'auth.password_check_failed',
      'auth.pin_set',
      'auth.password_changed',
    ]);
  });

  it('records permission changes: roles before and after, and users', async () => {
    const cashier = (await db.selectFrom('role').select('id').where('code', '=', 'cashier').executeTakeFirstOrThrow())
      .id;
    await as(app, admin, 'patch', `/roles/${cashier}`).send({ permissions: ['pos.sell'] });
    const created = await as(app, admin, 'post', '/users').send({
      username: 'selam',
      fullName: 'Selam Haile',
      roleIds: [cashier],
      branchIds: [branchId],
    });
    const userId = created.body.user.id;
    await as(app, admin, 'patch', `/users/${userId}`).send({ isActive: false });
    await as(app, admin, 'post', `/users/${userId}/reset-password`);

    const events = await recorded();
    expect(events.map((e) => [e.action, e.user_id, e.entity_id])).toEqual([
      ['role.updated', adminId, cashier],
      ['user.created', adminId, userId],
      ['user.updated', adminId, userId],
      ['user.password_reset', adminId, userId],
    ]);
    expect(events[0]?.data).toMatchObject({
      code: 'cashier',
      before: { permissions: expect.arrayContaining(['pos.void']) },
      after: { permissions: ['pos.sell'] },
    });
    expect(events[2]?.data).toEqual({ username: 'selam', before: { isActive: true }, after: { isActive: false } });
    expect(JSON.stringify(events)).not.toContain(created.body.temporaryPassword);
  });

  it('records settings changes with the value before and after', async () => {
    await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'organization', value: 'two_step' });
    await as(app, admin, 'put', '/settings/pos.counter_mode').send({ scope: 'organization', value: 'single_step' });
    await as(app, admin, 'delete', '/settings/pos.counter_mode?scope=organization');
    await as(app, admin, 'delete', '/settings/pos.counter_mode?scope=organization'); // nothing to clear
    expect((await recorded()).map((e) => [e.action, e.entity_id, e.data])).toEqual([
      [
        'setting.changed',
        'pos.counter_mode',
        { scope: 'organization', branchId: null, before: null, after: 'two_step' },
      ],
      [
        'setting.changed',
        'pos.counter_mode',
        { scope: 'organization', branchId: null, before: 'two_step', after: 'single_step' },
      ],
      ['setting.cleared', 'pos.counter_mode', { scope: 'organization', branchId: null, before: 'single_step' }],
    ]);
  });

  it('records nothing for a change that was refused', async () => {
    const adminRole = (
      await db.selectFrom('role').select('id').where('code', '=', 'administrator').executeTakeFirstOrThrow()
    ).id;
    const res = await as(app, admin, 'patch', `/roles/${adminRole}`).send({ isActive: false });
    expect(res.body.error.code).toBe('LAST_ADMINISTRATOR');
    expect(await recorded()).toEqual([]);
  });

  it('leaves an intact chain', async () => {
    await login('admin', 'wrong password!');
    await signIn(app, 'admin');
    expect(await verifyAuditChain(db)).toMatchObject({ ok: true });
  });
});

describe('GET /audit-events', () => {
  it('answers events newest first, with their place in the chain', async () => {
    await login('ghost', 'any password at all');
    const res = await as(app, admin, 'get', '/audit-events?limit=2');
    expect(res.status).toBe(200);
    const [newest, older] = res.body.events;
    expect(newest).toMatchObject({
      action: 'auth.login_failed',
      userId: null,
      userName: null,
      data: { username: 'ghost' },
    });
    // Who, by name: the log is read by people, not only by the chain check.
    const name = (
      await db.selectFrom('app_user').select('full_name').where('id', '=', adminId).executeTakeFirstOrThrow()
    ).full_name;
    expect(older).toMatchObject({ action: 'auth.login', userId: adminId, userName: name, branchId });
    expect(newest.prevHash).toBe(older.hash);
    expect(newest.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(BigInt(newest.seq)).toBeGreaterThan(BigInt(older.seq));
  });

  it('pages with `before` and filters by action prefix, user and entity', async () => {
    for (const name of ['ghost1', 'ghost2', 'ghost3']) await login(name, 'any password at all');
    const first = await as(app, admin, 'get', '/audit-events?action=auth.login_failed&limit=2');
    expect(first.body.events.map((e: { data: { username: string } }) => e.data.username)).toEqual(['ghost3', 'ghost2']);
    const second = await as(
      app,
      admin,
      'get',
      `/audit-events?action=auth.login_failed&limit=2&before=${first.body.nextBefore}`,
    );
    expect(second.body.events[0].data.username).toBe('ghost1');

    const auth = await as(app, admin, 'get', `/audit-events?action=auth&userId=${adminId}`);
    expect(auth.body.events.map((e: { action: string }) => e.action)).toContain('auth.login');
    const byEntity = await as(app, admin, 'get', `/audit-events?entityType=user&entityId=${adminId}&limit=500`);
    expect(byEntity.body.events.every((e: { entityId: string }) => e.entityId === adminId)).toBe(true);
    const none = await as(app, admin, 'get', '/audit-events?from=2020-01-01T00:00:00Z&to=2020-12-31T00:00:00Z');
    expect(none.body).toEqual({ events: [], nextBefore: null });
  });

  it('refuses a bad filter', async () => {
    expect((await as(app, admin, 'get', '/audit-events?limit=0')).status).toBe(400);
  });
});
