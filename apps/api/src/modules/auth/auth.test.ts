import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_ACTOR } from '../audit/audit.service.js';
import { createApp, DEFAULT_AUTH } from '../../app.js';
import { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { hashSecret } from '../../lib/password.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';
import { insertUser } from '../users/users.repository.js';
import { createFirstAdministrator } from '../users/users.service.js';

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

beforeEach(async () => {
  await resetBusinessData(owner);
  ({ branch } = await setupInstallation(db, setupRequest()));
  app = createApp({ db }); // a fresh app: a fresh per-computer limiter
});

async function addUser(
  username: string,
  options: { pin?: string; mustChangePassword?: boolean; branchIds?: string[] } = {},
): Promise<string> {
  const id = await insertUser(db, {
    username,
    fullName: `${username} Tesfaye`,
    passwordHash: await hashSecret(PASSWORD),
    mustChangePassword: options.mustChangePassword ?? false,
    createdBy: null,
  });
  if (options.pin) {
    await db
      .updateTable('app_user')
      .set({ pin_hash: await hashSecret(options.pin) })
      .where('id', '=', id)
      .execute();
  }
  for (const branchId of options.branchIds ?? [branch.id]) {
    await db.insertInto('user_branch').values({ user_id: id, branch_id: branchId }).execute();
  }
  return id;
}

/** The `name=value` of the session cookie a response set. */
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

async function signIn(username: string, password = PASSWORD, extra: Record<string, string> = {}): Promise<Signed> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { cookie: sessionCookie(res), csrf: res.body.csrfToken, body: res.body };
}

const post = (path: string, who: Signed, body: object = {}) =>
  request(app).post(`/api/v1${path}`).set('Cookie', who.cookie).set('X-CSRF-Token', who.csrf).send(body);
const getSession = (who: Signed) => request(app).get('/api/v1/auth/session').set('Cookie', who.cookie);
const login = (body: object) => request(app).post('/api/v1/auth/login').send(body);

const sessionRows = () =>
  db.selectFrom('session').select(['user_id', 'ended_reason']).orderBy('created_at').orderBy('id').execute();
/** Moves a user's session clock back, as if they had been away. */
const idleFor = (minutes: number) =>
  sql`UPDATE session SET last_seen_at = now() - make_interval(mins => ${minutes})`.execute(owner.db);

describe('POST /auth/login', () => {
  it('opens a session: an HTTP-only, SameSite=Strict, Secure cookie and a CSRF token', async () => {
    const userId = await addUser('abebe');
    const res = await login({ username: ' Abebe ', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0] ?? '';
    expect(cookie).toMatch(
      /^pms_session=[\w-]{43}; Max-Age=43200; Path=\/api; Expires=.+; HttpOnly; Secure; SameSite=Strict$/,
    );
    expect(res.body).toMatchObject({
      user: { id: userId, username: 'abebe', fullName: 'abebe Tesfaye', mustChangePassword: false, hasPin: false },
      branch: { id: branch.id, code: 'B01' },
      locked: false,
    });
    expect(res.body.csrfToken).toMatch(/^[\w-]{43}$/);

    // Only the token's SHA-256 is stored.
    const token = sessionCookie(res).split('=')[1] as string;
    const stored = await db.selectFrom('session').select(['token_hash', 'csrf_token', 'ip']).executeTakeFirstOrThrow();
    expect(stored.token_hash).toEqual(createHash('sha256').update(token).digest());
    expect(stored.csrf_token).toBe(res.body.csrfToken);

    const again = await getSession({ cookie: sessionCookie(res), csrf: '', body: null });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(res.body);
  });

  it('refuses a wrong password, an unknown user and a deactivated user alike', async () => {
    await addUser('abebe');
    const retired = await addUser('retired');
    await db.updateTable('app_user').set({ is_active: false }).where('id', '=', retired).execute();

    for (const body of [
      { username: 'abebe', password: 'wrong password!' },
      { username: 'nobody', password: PASSWORD },
      { username: 'retired', password: PASSWORD },
    ]) {
      const res = await login(body);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Wrong username, password or PIN' });
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('locks the account after 5 wrong passwords in a row, even against the right one', async () => {
    const userId = await addUser('abebe');
    for (let i = 0; i < 5; i++) expect((await login({ username: 'abebe', password: `wrong ${i}` })).status).toBe(401);

    const locked = await login({ username: 'abebe', password: PASSWORD });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(14 * 60);
    expect(locked.body.error.details.retryAfterSeconds).toBe(Number(locked.headers['retry-after']));

    // The lock ends after its time; a success clears the count.
    await sql`UPDATE app_user SET locked_until = now() - interval '1 second'`.execute(owner.db);
    await signIn('abebe');
    const user = await db.selectFrom('app_user').selectAll().where('id', '=', userId).executeTakeFirstOrThrow();
    expect([user.failed_attempts, user.locked_until]).toEqual([0, null]);
  });

  it('makes a computer wait after too many failed sign-ins, whatever the usernames', async () => {
    app = createApp({
      db,
      auth: { ...DEFAULT_AUTH, limiter: new AttemptLimiter({ maxFailures: 3, windowSeconds: 600 }) },
    });
    await addUser('abebe');
    for (const username of ['guess1', 'guess2', 'guess3'])
      expect((await login({ username, password: 'nope' })).status).toBe(401);

    const res = await login({ username: 'abebe', password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(590);
  });

  it('opens the branch named when the user works in several, and refuses one they do not work in', async () => {
    const b02 = await db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Piassa', name_am: 'ፒያሳ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await addUser('roaming', { branchIds: [branch.id, b02.id] });
    await addUser('homeless', { branchIds: [] });

    const choose = await login({ username: 'roaming', password: PASSWORD });
    expect(choose.status).toBe(403);
    expect(choose.body.error).toMatchObject({ code: 'NO_BRANCH_ACCESS', details: { reason: 'choose_branch' } });
    expect((await signIn('roaming', PASSWORD, { branchCode: 'B02' })).body.branch.code).toBe('B02');

    expect((await login({ username: 'homeless', password: PASSWORD })).body.error).toMatchObject({
      code: 'NO_BRANCH_ACCESS',
      details: { reason: 'no_branch' },
    });
    expect((await login({ username: 'roaming', password: PASSWORD, branchCode: 'B09' })).body.error.details).toEqual({
      reason: 'not_your_branch',
    });
  });
});

describe('CSRF', () => {
  it('refuses POST without the session’s token, and accepts it with', async () => {
    await addUser('abebe');
    const me = await signIn('abebe');

    const missing = await request(app)
      .post('/api/v1/auth/pin')
      .set('Cookie', me.cookie)
      .send({ password: PASSWORD, pin: PIN });
    expect([missing.status, missing.body.error.code]).toEqual([403, 'CSRF_FAILED']);
    const wrong = await post('/auth/pin', { ...me, csrf: 'x'.repeat(43) }, { password: PASSWORD, pin: PIN });
    expect(wrong.body.error.code).toBe('CSRF_FAILED');
    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', me.cookie);
    expect(logout.body.error.code).toBe('CSRF_FAILED');

    expect((await post('/auth/pin', me, { password: PASSWORD, pin: PIN })).status).toBe(204);
  });

  it("does not accept another session's token", async () => {
    await addUser('abebe');
    await addUser('sara');
    const abebe = await signIn('abebe');
    const sara = await signIn('sara');
    const res = await post('/auth/pin', { ...abebe, csrf: sara.csrf }, { password: PASSWORD, pin: PIN });
    expect(res.body.error.code).toBe('CSRF_FAILED');
  });
});

describe('POST /auth/logout', () => {
  it('ends the session and clears the cookie', async () => {
    await addUser('abebe');
    const me = await signIn('abebe');
    const res = await post('/auth/logout', me);
    expect(res.status).toBe(204);
    expect(([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]).toMatch(
      /^pms_session=; Path=\/api; Expires=Thu, 01 Jan 1970/,
    );

    const after = await getSession(me);
    expect([after.status, after.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(await sessionRows()).toEqual([expect.objectContaining({ ended_reason: 'logout' })]);
  });

  it('answers UNAUTHENTICATED to a made-up cookie', async () => {
    const res = await request(app).get('/api/v1/auth/session').set('Cookie', 'pms_session=forged');
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('timeouts', () => {
  it('end a session idle for longer than the idle timeout', async () => {
    await addUser('abebe');
    const me = await signIn('abebe');
    await idleFor(DEFAULT_AUTH.idleTimeoutMinutes);

    const res = await getSession(me);
    expect([res.status, res.body.error.code]).toEqual([401, 'SESSION_EXPIRED']);
    expect(await sessionRows()).toEqual([expect.objectContaining({ ended_reason: 'expired' })]);
    expect((await getSession(me)).body.error.code).toBe('UNAUTHENTICATED');
  });

  it('end a session at its absolute end, however active', async () => {
    await addUser('abebe');
    const me = await signIn('abebe');
    await sql`UPDATE session SET created_at = now() - interval '13 hours', expires_at = now() - interval '1 hour'`.execute(
      owner.db,
    );
    expect((await getSession(me)).body.error.code).toBe('SESSION_EXPIRED');
  });

  it('end the sessions of a user who is deactivated', async () => {
    const userId = await addUser('abebe');
    const me = await signIn('abebe');
    await db.updateTable('app_user').set({ is_active: false }).where('id', '=', userId).execute();
    expect((await getSession(me)).body.error.code).toBe('UNAUTHENTICATED');
    expect(await sessionRows()).toEqual([expect.objectContaining({ ended_reason: 'deactivated' })]);
  });
});

describe('idle lock', () => {
  it('locks the terminal after the idle lock time; it can show its state, but do nothing else', async () => {
    await addUser('abebe', { pin: PIN });
    const me = await signIn('abebe');
    await idleFor(6);

    const state = await getSession(me);
    expect([state.status, state.body.locked]).toEqual([200, true]);
    const blocked = await post('/auth/pin', me, { password: PASSWORD, pin: '9999' });
    expect([blocked.status, blocked.body.error.code]).toEqual([423, 'SESSION_LOCKED']);

    // Reading the state is not activity: it stays locked.
    expect((await getSession(me)).body.locked).toBe(true);
  });

  it('unlocks with the same user’s PIN, as a new session', async () => {
    await addUser('abebe', { pin: PIN });
    const me = await signIn('abebe');
    await idleFor(6);

    const res = await post('/auth/switch', me, { username: 'abebe', pin: PIN });
    expect([res.status, res.body.locked, res.body.user.username]).toEqual([200, false, 'abebe']);
    expect(sessionCookie(res)).not.toBe(me.cookie);
    expect((await getSession(me)).body.error.code).toBe('UNAUTHENTICATED');
  });

  it('follows the branch setting, which can turn it off', async () => {
    await addUser('abebe');
    const me = await signIn('abebe');
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'security.idle_lock_minutes', value: 30, branchId: branch.id });
    await idleFor(20);
    expect((await getSession(me)).body.locked).toBe(false);
    await writeSetting(db, {
      actor: SYSTEM_ACTOR,
      key: 'security.idle_lock_minutes',
      value: null,
      branchId: branch.id,
    });
    await idleFor(300);
    expect((await getSession(me)).body.locked).toBe(false);
  });
});

describe('POST /auth/switch (PIN quick switch)', () => {
  it('hands the terminal to another user of the branch; the first session ends', async () => {
    const abebeId = await addUser('abebe');
    const saraId = await addUser('sara', { pin: PIN });
    const abebe = await signIn('abebe');

    const res = await post('/auth/switch', abebe, { username: 'sara', pin: PIN });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { id: saraId, hasPin: true }, branch: { id: branch.id } });
    const sara = { cookie: sessionCookie(res), csrf: res.body.csrfToken as string, body: res.body };
    expect((await getSession(sara)).body.user.username).toBe('sara');
    expect((await getSession(abebe)).body.error.code).toBe('UNAUTHENTICATED');
    expect(await sessionRows()).toEqual([
      { user_id: abebeId, ended_reason: 'switched' },
      { user_id: saraId, ended_reason: null },
    ]);
  });

  it('refuses a wrong PIN or a user without one, counting wrong PINs towards the lockout', async () => {
    await addUser('abebe');
    const saraId = await addUser('sara', { pin: PIN });
    await addUser('nopin');
    const abebe = await signIn('abebe');

    for (const body of [
      { username: 'sara', pin: '0000' },
      { username: 'nopin', pin: PIN },
      { username: 'ghost', pin: PIN },
    ]) {
      const res = await post('/auth/switch', abebe, body);
      expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_CREDENTIALS']);
    }
    const sara = await db
      .selectFrom('app_user')
      .select('failed_attempts')
      .where('id', '=', saraId)
      .executeTakeFirstOrThrow();
    expect(sara.failed_attempts).toBe(1);
    expect((await getSession(abebe)).body.user.username).toBe('abebe'); // the terminal is still Abebe's
  });

  it("refuses a user who does not work in the terminal's branch", async () => {
    const b02 = await db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Piassa', name_am: 'ፒያሳ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await addUser('abebe');
    await addUser('visitor', { pin: PIN, branchIds: [b02.id] });
    const abebe = await signIn('abebe');
    const res = await post('/auth/switch', abebe, { username: 'visitor', pin: PIN });
    expect([res.status, res.body.error.code]).toEqual([403, 'NO_BRANCH_ACCESS']);
  });

  it('needs a signed-in terminal: a PIN cannot open a session alone', async () => {
    await addUser('sara', { pin: PIN });
    const res = await request(app).post('/api/v1/auth/switch').send({ username: 'sara', pin: PIN });
    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });
});

describe('forced password change and the first administrator', () => {
  it('lets a new administrator do nothing but change the one-time password', async () => {
    const admin = await createFirstAdministrator(db, { username: 'admin', fullName: 'Hana Girma' });
    expect(admin.branchCodes).toEqual(['B01']);
    const me = await signIn('admin', admin.temporaryPassword);
    expect(me.body.user.mustChangePassword).toBe(true);

    const blocked = await post('/auth/pin', me, { password: admin.temporaryPassword, pin: PIN });
    expect([blocked.status, blocked.body.error.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED']);
    expect((await getSession(me)).status).toBe(200);

    const wrong = await post('/auth/password', me, {
      currentPassword: 'not it at all',
      newPassword: 'a brand new password',
    });
    expect([wrong.status, wrong.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(wrong.body.error.details.issues[0].path).toEqual(['body', 'currentPassword']);
    const short = await post('/auth/password', me, { currentPassword: admin.temporaryPassword, newPassword: 'short' });
    expect(short.body.error.code).toBe('VALIDATION_FAILED');

    const changed = await post('/auth/password', me, {
      currentPassword: admin.temporaryPassword,
      newPassword: 'a brand new password',
    });
    expect([changed.status, changed.body.user.mustChangePassword]).toEqual([200, false]);
    expect((await post('/auth/pin', me, { password: 'a brand new password', pin: PIN })).status).toBe(204);

    expect((await login({ username: 'admin', password: admin.temporaryPassword })).status).toBe(401);
    await signIn('admin', 'a brand new password');
  });

  it("ends the user's other sessions when the password changes", async () => {
    await addUser('abebe');
    const counter = await signIn('abebe');
    const office = await signIn('abebe');
    expect(
      (await post('/auth/password', office, { currentPassword: PASSWORD, newPassword: 'another long password' }))
        .status,
    ).toBe(200);
    expect((await getSession(counter)).body.error.code).toBe('UNAUTHENTICATED');
    expect((await getSession(office)).status).toBe(200);
    expect((await sessionRows()).map((r) => r.ended_reason)).toEqual(['password_changed', null]);
  });

  it('creates the first administrator once, after setup, storing only a hash', async () => {
    const admin = await createFirstAdministrator(db, { username: 'admin', fullName: 'Hana Girma' });
    const row = await db.selectFrom('app_user').selectAll().executeTakeFirstOrThrow();
    expect(row.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(row.password_hash).not.toContain(admin.temporaryPassword);
    await expect(createFirstAdministrator(db, { username: 'admin2', fullName: 'X' })).rejects.toMatchObject({
      code: 'ALREADY_SET_UP',
    });

    await resetBusinessData(owner);
    await expect(createFirstAdministrator(db, { username: 'admin', fullName: 'X' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('PUT /auth/preferences', () => {
  const put = (who: Signed, body: object) =>
    request(app).put('/api/v1/auth/preferences').set('Cookie', who.cookie).set('X-CSRF-Token', who.csrf).send(body);

  it("sets the user's own language and calendar, kept for the next sign-in", async () => {
    await addUser('abebe');
    const who = await signIn('abebe');
    expect(who.body.user).toMatchObject({ language: 'am', calendar: 'ethiopian' });

    const res = await put(who, { language: 'en', calendar: 'gregorian' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ language: 'en', calendar: 'gregorian' });
    expect((await signIn('abebe')).body.user).toMatchObject({ language: 'en', calendar: 'gregorian' });
  });

  it('is allowed before the forced password change, and refuses unknown values', async () => {
    await addUser('abebe', { mustChangePassword: true });
    const who = await signIn('abebe');
    expect((await put(who, { language: 'en' })).status).toBe(200);
    expect((await put(who, { language: 'fr' })).status).toBe(400);
    expect((await put(who, {})).status).toBe(400);
  });
});

describe('user and session tables', () => {
  it("cannot be deleted by the API's user", async () => {
    await addUser('abebe');
    await signIn('abebe');
    expect(await pgErrorCode(db.deleteFrom('session').execute())).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('app_user').execute())).toBe('42501');
  });

  it('store only Argon2id hashes and require a licence number for pharmacists', async () => {
    const plain = db.insertInto('app_user').values({ username: 'plain', full_name: 'P', password_hash: 'secret' });
    expect(await pgErrorCode(plain.execute())).toBe('23514');
    const userId = await addUser('abebe');
    const pharmacist = db.updateTable('app_user').set({ qualification: 'pharmacist' }).where('id', '=', userId);
    expect(await pgErrorCode(pharmacist.execute())).toBe('23514');
  });
});
