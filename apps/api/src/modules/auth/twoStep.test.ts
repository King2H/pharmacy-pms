import { sql } from 'kysely';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { SYSTEM_ACTOR } from '../audit/audit.service.js';
import { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { hashSecret } from '../../lib/password.js';
import { base32Decode, timeStep, totpCode } from '../../lib/totp.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';
import { grantRoleByCode, insertUser } from '../users/users.repository.js';
import { breakGlass } from '../users/users.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const PASSWORD = 'counter password 1';
const PIN = '4821';
let branch: { id: string; code: string };
let app: ReturnType<typeof createApp>;
let auditStart: number;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({ branch } = await setupInstallation(db, setupRequest()));
  await writeSetting(db, { key: 'security.two_step_required', value: true, branchId: null, actor: SYSTEM_ACTOR });
  // Generous per-computer limits: the lockout per account is what these tests look at.
  app = createApp({
    db,
    auth: {
      idleTimeoutMinutes: 480,
      absoluteTimeoutHours: 12,
      cookieSecure: true,
      limiter: new AttemptLimiter({ maxFailures: 1000, windowSeconds: 900 }),
    },
  });
  auditStart = Number(
    (await sql<{ seq: string }>`SELECT coalesce(max(seq), 0) AS seq FROM audit_event`.execute(db)).rows[0]!.seq,
  );
});

async function addUser(username: string, role: string | null): Promise<string> {
  const id = await insertUser(db, {
    username,
    fullName: `${username} Tesfaye`,
    passwordHash: await hashSecret(PASSWORD),
    mustChangePassword: false,
    createdBy: null,
  });
  await db
    .updateTable('app_user')
    .set({ pin_hash: await hashSecret(PIN) })
    .where('id', '=', id)
    .execute();
  await db.insertInto('user_branch').values({ user_id: id, branch_id: branch.id }).execute();
  if (role) await grantRoleByCode(db, id, role);
  return id;
}

function sessionCookie(res: Response): string {
  const header = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('pms_session='));
  if (!header) throw new Error(`No session cookie in ${res.status} ${JSON.stringify(res.body)}`);
  return header.split(';')[0] as string;
}

interface Signed {
  cookie: string;
  csrf: string;
  body: Response['body'];
}

async function passwordStep(username: string, password = PASSWORD): Promise<Signed> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { cookie: sessionCookie(res), csrf: res.body.csrfToken, body: res.body };
}

const post = (path: string, who: Signed, body: object = {}) =>
  request(app).post(`/api/v1${path}`).set('Cookie', who.cookie).set('X-CSRF-Token', who.csrf).send(body);
const get = (path: string, who: Signed) => request(app).get(`/api/v1${path}`).set('Cookie', who.cookie);

/** A code from the app with this base32 secret, `offset` steps from now. */
const codeFor = (secret: string, offset = 0) => totpCode(base32Decode(secret), timeStep(new Date()) + offset);

/** Signs in a user who must set up two-step sign-in, sets it up; their secret and recovery codes. */
async function enrol(username: string): Promise<{ who: Signed; secret: string; recoveryCodes: string[] }> {
  const who = await passwordStep(username);
  expect(who.body.secondFactor).toBe('setup');
  const setup = await post('/auth/two-step/setup', who);
  expect(setup.status, JSON.stringify(setup.body)).toBe(200);
  const confirmed = await post('/auth/two-step/confirm', who, { code: codeFor(setup.body.secret) });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  return { who, secret: setup.body.secret, recoveryCodes: confirmed.body.recoveryCodes };
}

/** Makes the code just used stale, as if the next 30 seconds had come: the next code is then a new one. */
const nextStep = (userId: string) =>
  db
    .updateTable('user_two_step')
    .set({ last_step: sql`last_step - 2` })
    .where('user_id', '=', userId)
    .execute();

async function auditActions(): Promise<string[]> {
  const rows = await db
    .selectFrom('audit_event')
    .select('action')
    .where('seq', '>', String(auditStart))
    .orderBy('seq')
    .execute();
  return rows.map((row) => row.action);
}

describe('two-step sign-in (#170)', () => {
  it('requires it for administration, price and controlled-medicine roles only', async () => {
    for (const [username, role, expected] of [
      ['owner1', 'owner', 'setup'],
      ['admin1', 'administrator', 'setup'],
      ['pharm1', 'pharmacist', 'setup'],
      ['cash1', 'cashier', null],
      ['tech1', 'technician', null],
    ] as const) {
      await addUser(username, role);
      const who = await passwordStep(username);
      expect(who.body.secondFactor, username).toBe(expected);
      expect(who.body.twoStep.required, username).toBe(expected !== null);
    }
  });

  it('is not required while the rollout setting is off', async () => {
    await writeSetting(db, { key: 'security.two_step_required', value: false, branchId: null, actor: SYSTEM_ACTOR });
    await addUser('owner1', 'owner');
    const who = await passwordStep('owner1');
    expect(who.body.secondFactor).toBeNull();
    expect(who.body.twoStep).toEqual({ enabled: false, required: false, recoveryCodesLeft: 0 });
  });

  it('a session waiting for its second step reaches only the two-step routes, with no permissions', async () => {
    await addUser('owner1', 'owner');
    const who = await passwordStep('owner1');
    expect(who.body.permissions).toEqual([]);
    const blocked = await get('/users', who);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TWO_STEP_SETUP_REQUIRED');
    expect((await post('/auth/switch', who, { username: 'owner1', pin: PIN })).body.error.code).toBe(
      'TWO_STEP_SETUP_REQUIRED',
    );
    expect((await get('/auth/session', who)).status).toBe(200);
    // It lives 10 minutes until it is done.
    const row = await db
      .selectFrom('session')
      .select(sql<number>`extract(epoch FROM expires_at - created_at)::int`.as('seconds'))
      .executeTakeFirstOrThrow();
    expect(row.seconds).toBe(600);
  });

  it('sets up the app: a code from it opens the session, with ten recovery codes, and the secret is sealed', async () => {
    const userId = await addUser('owner1', 'owner');
    const { who, secret, recoveryCodes } = await enrol('owner1');
    expect(recoveryCodes).toHaveLength(10);
    for (const code of recoveryCodes) expect(code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const session = await get('/auth/session', who);
    expect(session.body.secondFactor).toBeNull();
    expect(session.body.permissions).toContain('users.manage');
    expect(session.body.twoStep).toEqual({ enabled: true, required: true, recoveryCodesLeft: 10 });
    expect((await get('/users', who)).status).toBe(200);
    // ASVS V6: the database holds neither the secret nor the recovery codes in the clear.
    const row = await db
      .selectFrom('user_two_step')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirstOrThrow();
    expect(row.secret!.includes(base32Decode(secret))).toBe(false);
    expect(row.pending_secret).toBeNull();
    const hashes = await db.selectFrom('user_recovery_code').select('code_hash').execute();
    for (const { code_hash } of hashes) expect(code_hash.toString('utf8')).not.toContain(recoveryCodes[0]!.slice(0, 4));
    expect(await auditActions()).toEqual(expect.arrayContaining(['auth.login', 'auth.two_step_set_up']));
  });

  it('the next sign-in asks for the code; a wrong, expired or reused code is refused and counted', async () => {
    const userId = await addUser('owner1', 'owner');
    const { secret } = await enrol('owner1');
    await nextStep(userId);
    const who = await passwordStep('owner1');
    expect(who.body.secondFactor).toBe('code');
    expect((await get('/users', who)).body.error.code).toBe('TWO_STEP_REQUIRED');

    for (const code of ['000000', codeFor(secret, -3), codeFor(secret, 3)]) {
      const refused = await post('/auth/two-step/verify', who, { code });
      expect(refused.status).toBe(401);
      expect(refused.body.error.code).toBe('INVALID_TWO_STEP_CODE');
    }
    const failures = await db
      .selectFrom('app_user')
      .select('failed_attempts')
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    expect(failures.failed_attempts).toBe(3);

    const code = codeFor(secret);
    const accepted = await post('/auth/two-step/verify', who, { code });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.secondFactor).toBeNull();
    expect(accepted.body.permissions).toContain('users.manage');
    expect((await get('/users', who)).status).toBe(200);

    // The same code cannot open a second session (single use, ASVS V6).
    const again = await passwordStep('owner1');
    expect((await post('/auth/two-step/verify', again, { code })).body.error.code).toBe('INVALID_TWO_STEP_CODE');
    expect(await auditActions()).toEqual(expect.arrayContaining(['auth.two_step_failed']));
  });

  it('locks the account after too many wrong codes, like wrong passwords', async () => {
    const userId = await addUser('owner1', 'owner');
    const { secret } = await enrol('owner1');
    await nextStep(userId);
    const who = await passwordStep('owner1');
    let last: Response | undefined;
    for (let attempt = 0; attempt < 6; attempt++) last = await post('/auth/two-step/verify', who, { code: '000000' });
    expect(last!.body.error.code).toBe('ACCOUNT_LOCKED');
    expect((await post('/auth/two-step/verify', who, { code: codeFor(secret) })).body.error.code).toBe(
      'ACCOUNT_LOCKED',
    );
  });

  it('a recovery code signs in once', async () => {
    await addUser('owner1', 'owner');
    const { recoveryCodes } = await enrol('owner1');
    const who = await passwordStep('owner1');
    const typed = recoveryCodes[3]!.toLowerCase().replace(/-/g, ' ');
    const accepted = await post('/auth/two-step/verify', who, { recoveryCode: typed });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.twoStep.recoveryCodesLeft).toBe(9);

    const again = await passwordStep('owner1');
    const reused = await post('/auth/two-step/verify', again, { recoveryCode: recoveryCodes[3] });
    expect(reused.body.error.code).toBe('INVALID_TWO_STEP_CODE');
    expect(await auditActions()).toEqual(expect.arrayContaining(['auth.recovery_code_used', 'auth.two_step_failed']));
  });

  it('cannot be turned off when the roles require it; can when chosen', async () => {
    const ownerId = await addUser('owner1', 'owner');
    const owner1 = await enrol('owner1');
    await nextStep(ownerId);
    const refused = await post('/auth/two-step/off', owner1.who, { password: PASSWORD, code: codeFor(owner1.secret) });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.reason).toBe('required');

    // A cashier turns it on, then off, with the password and a code.
    const cashierId = await addUser('cash1', 'cashier');
    const cashier = await passwordStep('cash1');
    expect((await post('/auth/two-step/setup', cashier)).body.error.code).toBe('VALIDATION_FAILED');
    const setup = await post('/auth/two-step/setup', cashier, { password: PASSWORD });
    expect(setup.status).toBe(200);
    const confirmed = await post('/auth/two-step/confirm', cashier, { code: codeFor(setup.body.secret) });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.session.twoStep.enabled).toBe(true);
    expect((await passwordStep('cash1')).body.secondFactor).toBe('code');
    await nextStep(cashierId);
    const off = await post('/auth/two-step/off', cashier, { password: PASSWORD, code: codeFor(setup.body.secret) });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.twoStep.enabled).toBe(false);
    expect((await passwordStep('cash1')).body.secondFactor).toBeNull();
    expect(await auditActions()).toEqual(expect.arrayContaining(['auth.two_step_turned_off']));
  });

  it('a new app replaces the old one only once a code from it confirms it, and ends other sessions', async () => {
    const userId = await addUser('owner1', 'owner');
    const first = await enrol('owner1');
    await nextStep(userId);
    const other = await passwordStep('owner1');
    await post('/auth/two-step/verify', other, { code: codeFor(first.secret) });
    const setup = await post('/auth/two-step/setup', first.who, { password: PASSWORD });
    expect(setup.status).toBe(200);
    // Until confirmed, the old app still works and the new one does not.
    const confirmed = await post('/auth/two-step/confirm', first.who, { code: codeFor(setup.body.secret) });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect((await get('/auth/session', other)).body.error.code).toBe('UNAUTHENTICATED');
    expect((await get('/auth/session', first.who)).status).toBe(200);
    expect((await post('/auth/two-step/confirm', first.who, { code: '123456' })).body.error.details.reason).toBe(
      'nothing_to_confirm',
    );
  });

  it('renews the recovery codes with the password; the old ones stop working', async () => {
    await addUser('owner1', 'owner');
    const { who, recoveryCodes } = await enrol('owner1');
    const renewed = await post('/auth/two-step/recovery-codes', who, { password: PASSWORD });
    expect(renewed.status).toBe(200);
    expect(renewed.body.recoveryCodes).toHaveLength(10);
    const next = await passwordStep('owner1');
    expect((await post('/auth/two-step/verify', next, { recoveryCode: recoveryCodes[0] })).status).toBe(401);
    expect((await post('/auth/two-step/verify', next, { recoveryCode: renewed.body.recoveryCodes[0] })).status).toBe(
      200,
    );
  });
});

describe('PIN switch with two-step sign-in (#170)', () => {
  it('a PIN switch opens counter work only: no administration', async () => {
    await addUser('owner1', 'owner');
    await addUser('cash1', 'cashier');
    await enrol('owner1');
    const cashier = await passwordStep('cash1');
    const switched = await post('/auth/switch', cashier, { username: 'owner1', pin: PIN });
    expect(switched.status, JSON.stringify(switched.body)).toBe(200);
    expect(switched.body.signIn).toBe('pin');
    expect(switched.body.secondFactor).toBeNull();
    expect(switched.body.permissions).toContain('pos.sell');
    expect(switched.body.permissions).toContain('prices.change');
    for (const code of ['users.manage', 'roles.manage', 'settings.manage', 'backups.manage']) {
      expect(switched.body.permissions).not.toContain(code);
    }
    const who = { cookie: sessionCookie(switched), csrf: switched.body.csrfToken, body: switched.body };
    expect((await get('/users', who)).status).toBe(403);
    expect((await post('/auth/two-step/recovery-codes', who, { password: PASSWORD })).body.error.details.reason).toBe(
      'needs_password_sign_in',
    );
  });

  it('unlocking one’s own terminal with the PIN keeps the full sign-in', async () => {
    await addUser('owner1', 'owner');
    const { who } = await enrol('owner1');
    const unlocked = await post('/auth/switch', who, { username: 'owner1', pin: PIN });
    expect(unlocked.status).toBe(200);
    expect(unlocked.body.signIn).toBe('password');
    expect(unlocked.body.permissions).toContain('users.manage');
  });
});

describe('recovery by an administrator and at the console (#170)', () => {
  it('an administrator resets another user’s two-step sign-in: their sessions end and they set it up again', async () => {
    await addUser('admin1', 'administrator');
    const pharmacistId = await addUser('pharm1', 'pharmacist');
    const admin = await enrol('admin1');
    const pharmacist = await enrol('pharm1');
    const reset = await post(`/users/${pharmacistId}/two-step/reset`, admin.who);
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);
    expect((await get('/auth/session', pharmacist.who)).body.error.code).toBe('UNAUTHENTICATED');
    expect((await passwordStep('pharm1')).body.secondFactor).toBe('setup');
    const own = await post(
      `/users/${(await db.selectFrom('app_user').select('id').where('username', '=', 'admin1').executeTakeFirstOrThrow()).id}/two-step/reset`,
      admin.who,
    );
    expect(own.body.error.details.reason).toBe('own_account');
    expect(await auditActions()).toEqual(expect.arrayContaining(['user.two_step_reset']));
  });

  it('break-glass gives an administrator a one-time password and removes their two-step sign-in, audited', async () => {
    const adminId = await addUser('admin1', 'administrator');
    const admin = await enrol('admin1');
    await addUser('cash1', 'cashier');
    await expect(breakGlass(db, 'cash1')).rejects.toThrow('Break-glass is for an administrator');
    await expect(breakGlass(db, 'nobody')).rejects.toThrow('No active user');

    const result = await breakGlass(db, 'admin1');
    expect((await get('/auth/session', admin.who)).body.error.code).toBe('UNAUTHENTICATED');
    const who = await passwordStep('admin1', result.temporaryPassword);
    expect(who.body.secondFactor).toBe('setup');
    expect(who.body.user.mustChangePassword).toBe(true);
    const event = await db
      .selectFrom('audit_event')
      .select(['user_id', 'data'])
      .where('action', '=', 'user.break_glass')
      .where('entity_id', '=', adminId)
      .executeTakeFirstOrThrow();
    expect(event.user_id).toBeNull();
    expect(event.data).toMatchObject({ username: 'admin1' });
  });
});
