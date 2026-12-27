import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Queryable } from '../db/tx.js';
import { readCookie } from '../lib/cookies.js';
import { AppError } from '../lib/errors.js';
import type { AuditActor } from '../modules/audit/index.js';
import { recordActivity, resolveSession, type AuthLimits } from '../modules/auth/index.js';

export const SESSION_COOKIE = 'pms_session';
export const CSRF_HEADER = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface SessionRules {
  /** Let a locked terminal through (to read its state, unlock or log out). */
  allowLocked?: boolean;
  /** Let a user who must change their password through (to change it, read the session or log out). */
  allowPasswordChange?: boolean;
  /** Let a session still waiting for its two-step code or set-up through (#170): only the two-step routes. */
  allowSecondFactor?: boolean;
  /** Count the request as activity (resets the idle lock and timeout). Not for polling the session state. */
  activity?: boolean;
}

function sameToken(sent: string | undefined, expected: string): boolean {
  if (!sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Builds the guard every non-public route goes through: a live session from the cookie (UNAUTHENTICATED,
 * SESSION_EXPIRED), not locked (SESSION_LOCKED), password changed when required (PASSWORD_CHANGE_REQUIRED)
 * and, for POST/PUT/PATCH/DELETE, the session's CSRF token in X-CSRF-Token (CSRF_FAILED). Puts the session
 * on `req.auth`.
 */
export function sessionGuard(db: Queryable, limits: AuthLimits) {
  return (rules: SessionRules = {}) =>
    async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE);
      if (!token) throw new AppError('UNAUTHENTICATED', 'Sign in first');
      const context = await resolveSession(db, limits, token);

      if (!SAFE_METHODS.has(req.method) && !sameToken(req.get(CSRF_HEADER), context.csrfToken)) {
        throw new AppError('CSRF_FAILED', 'This request needs the X-CSRF-Token header of the session');
      }
      if (context.secondFactor && !rules.allowSecondFactor) {
        throw context.secondFactor === 'code'
          ? new AppError('TWO_STEP_REQUIRED', 'Enter the code from your authenticator app')
          : new AppError('TWO_STEP_SETUP_REQUIRED', 'Set up two-step sign-in first');
      }
      if (context.locked && !rules.allowLocked) {
        throw new AppError('SESSION_LOCKED', 'The terminal is locked; unlock it with a PIN');
      }
      if (context.user.mustChangePassword && !rules.allowPasswordChange) {
        throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Change your password first');
      }
      if ((rules.activity ?? true) && !context.locked) await recordActivity(db, context);
      req.auth = context;
      next();
    };
}

/** The session the guard put on the request; for controllers of guarded routes only. */
export function signedIn(req: Request) {
  if (!req.auth) throw new Error('signedIn() was called on a route without the session guard');
  return req.auth;
}

/** Who makes the request, for the audit trail: the signed-in user and branch, and the client's IP. */
export function auditActor(req: Request): AuditActor {
  const session = signedIn(req);
  return { userId: session.user.id, branchId: session.branch.id, ip: req.ip ?? null };
}
