import type { Qualification } from '@pms/shared';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import type { Queryable } from '../db/tx.js';
import { hashSecret } from '../lib/password.js';

export const STAFF_PASSWORD = 'counter password 1';
export const STAFF_PIN = '4821';

let roleCounter = 0;

/**
 * Adds a user who can sign in at once (no password change pending), with a role made for them that grants
 * exactly `permissions`, and/or the seeded roles named in `roles`.
 */
export async function addStaff(
  db: Queryable,
  username: string,
  options: {
    branchIds: string[];
    permissions?: readonly string[];
    roles?: readonly string[];
    qualification?: Qualification;
    pin?: boolean;
    /** The adjustment limit of the role made for them (0 by default; null for none). */
    adjustmentLimit?: string | null;
    /** The discount limit in percent of the role made for them (0 by default; null for none). */
    discountLimitPercent?: string | null;
  },
): Promise<string> {
  const qualification = options.qualification ?? 'none';
  const { id } = await db
    .insertInto('app_user')
    .values({
      username,
      full_name: `${username} Bekele`,
      password_hash: await hashSecret(STAFF_PASSWORD),
      pin_hash: options.pin ? await hashSecret(STAFF_PIN) : null,
      must_change_password: false,
      qualification,
      professional_licence_no: qualification === 'none' ? null : `PL-${username}`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  for (const branchId of options.branchIds) {
    await db.insertInto('user_branch').values({ user_id: id, branch_id: branchId }).execute();
  }
  const roleIds: string[] = [];
  if (options.permissions) {
    roleCounter += 1;
    const role = await db
      .insertInto('role')
      .values({
        code: `test_role_${roleCounter}`,
        name_en: `Role of ${username}`,
        name_am: 'ሙከራ',
        adjustment_limit: options.adjustmentLimit === undefined ? '0' : options.adjustmentLimit,
        discount_limit_percent: options.discountLimitPercent === undefined ? '0' : options.discountLimitPercent,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (options.permissions.length > 0) {
      await db
        .insertInto('role_permission')
        .values(options.permissions.map((code) => ({ role_id: role.id, permission_code: code })))
        .execute();
    }
    roleIds.push(role.id);
  }
  for (const code of options.roles ?? []) {
    roleIds.push((await db.selectFrom('role').select('id').where('code', '=', code).executeTakeFirstOrThrow()).id);
  }
  if (roleIds.length > 0) {
    await db
      .insertInto('user_role')
      .values(roleIds.map((roleId) => ({ user_id: id, role_id: roleId })))
      .execute();
  }
  return id;
}

/** A signed-in session: the cookie to send and its CSRF token. */
export interface Signed {
  cookie: string;
  csrf: string;
  body: Response['body'];
}

export function sessionCookie(res: Response): string {
  const header = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('pms_session='));
  if (!header) throw new Error(`No session cookie in ${res.status} ${JSON.stringify(res.body)}`);
  return header.split(';')[0] as string;
}

export async function signIn(app: Express, username: string, password = STAFF_PASSWORD): Promise<Signed> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`Sign-in of ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { cookie: sessionCookie(res), csrf: res.body.csrfToken, body: res.body };
}

/** A request as a signed-in user, with the CSRF token on unsafe methods. */
export function as(app: Express, who: Signed, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) {
  const req = request(app)[method](`/api/v1${path}`).set('Cookie', who.cookie);
  return method === 'get' ? req : req.set('X-CSRF-Token', who.csrf);
}
