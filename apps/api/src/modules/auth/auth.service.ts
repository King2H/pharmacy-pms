import { createHash, randomBytes } from 'node:crypto';
import { effectivePermissions } from '@pms/shared';
import type {
  ChangePasswordRequest,
  PermissionCode,
  LoginRequest,
  SessionResponse,
  SetPinRequest,
  SwitchUserRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, ValidationError } from '../../lib/errors.js';
import { hashSecret, UNKNOWN_USER_HASH, verifySecret } from '../../lib/password.js';
import { findGrantedPermissions } from '../access/access.repository.js';
import { readSetting } from '../settings/settings.service.js';
import { ACCOUNT_LOCKOUT, chooseBranch, sessionState } from './auth.policy.js';
import {
  endOtherSessions,
  endSession,
  findPasswordHash,
  findSessionByTokenHash,
  findUserBranches,
  findUserForSignIn,
  insertSession,
  recordSignInFailure,
  recordSignInSuccess,
  touchSession,
  updatePassword,
  updatePin,
  type BranchSummary,
  type SessionRow,
  type UserForSignIn,
} from './auth.repository.js';

export interface AuthLimits {
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
}

export interface ClientInfo {
  ip: string | undefined;
  userAgent: string | undefined;
}

/** The signed-in session of a request, as the session middleware puts it on `req.auth`. */
export interface SessionContext {
  sessionId: string;
  csrfToken: string;
  user: Omit<SessionRow['user'], 'isActive'>;
  branch: BranchSummary;
  /** Every permission the user's active roles grant, before the qualification check. */
  granted: string[];
  /** What the user may actually do: `granted` less clinical permissions their qualification does not allow. */
  permissions: PermissionCode[];
  locked: boolean;
  expiresAt: Date;
}

/** A new session: the token goes only into the cookie; the database keeps its SHA-256. */
export interface OpenedSession {
  token: string;
  session: SessionResponse;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest();
const randomToken = () => randomBytes(32).toString('base64url');

export function describeSession(context: SessionContext): SessionResponse {
  const { mustChangePassword, ...user } = context.user;
  return {
    user: { ...user, mustChangePassword },
    branch: context.branch,
    permissions: context.permissions,
    csrfToken: context.csrfToken,
    locked: context.locked,
    expiresAt: context.expiresAt.toISOString(),
  };
}

function refuseWhileLimited(limiter: AttemptLimiter, client: ClientInfo): void {
  const retryAfterSeconds = limiter.retryAfterSeconds(client.ip ?? 'unknown');
  if (retryAfterSeconds > 0) {
    throw new AppError('TOO_MANY_ATTEMPTS', 'Too many failed sign-ins from this computer; wait and try again', {
      retryAfterSeconds,
    });
  }
}

/**
 * Checks a password or PIN, counting failures against the account (lockout) and the computer (rate limit).
 * An unknown username is checked against a hash nobody knows, so it takes as long and fails the same way.
 */
export async function checkSecret(
  db: Queryable,
  limiter: AttemptLimiter,
  client: ClientInfo,
  user: UserForSignIn | undefined,
  storedHash: string | null | undefined,
  secret: string,
): Promise<UserForSignIn> {
  if (user && user.lockedForSeconds > 0) {
    throw new AppError('ACCOUNT_LOCKED', 'Too many wrong attempts: this account is locked for a while', {
      retryAfterSeconds: user.lockedForSeconds,
    });
  }
  const matches = await verifySecret(storedHash ?? UNKNOWN_USER_HASH, secret);
  if (!user || !storedHash || !matches || !user.isActive) {
    limiter.recordFailure(client.ip ?? 'unknown');
    if (user && storedHash && !matches) await recordSignInFailure(db, user.id, ACCOUNT_LOCKOUT);
    throw new AppError('INVALID_CREDENTIALS', 'Wrong username, password or PIN');
  }
  return user;
}

async function openSession(
  tx: Queryable,
  limits: AuthLimits,
  client: ClientInfo,
  userId: string,
  branchId: string,
): Promise<string> {
  const token = randomToken();
  await insertSession(tx, {
    tokenHash: hashToken(token),
    csrfToken: randomToken(),
    userId,
    branchId,
    absoluteTimeoutHours: limits.absoluteTimeoutHours,
    ip: client.ip ?? null,
    userAgent: client.userAgent?.slice(0, 300) ?? null,
  });
  return token;
}

async function opened(db: Queryable, limits: AuthLimits, token: string): Promise<OpenedSession> {
  return { token, session: describeSession(await resolveSession(db, limits, token)) };
}

/** Use case: sign in with username and password, at the user's branch (or the one named). */
export async function login(
  db: Queryable,
  limits: AuthLimits,
  limiter: AttemptLimiter,
  input: LoginRequest,
  client: ClientInfo,
): Promise<OpenedSession> {
  refuseWhileLimited(limiter, client);
  const found = await findUserForSignIn(db, input.username);
  const user = await checkSecret(db, limiter, client, found, found?.passwordHash, input.password);

  const choice = chooseBranch(await findUserBranches(db, user.id), input.branchCode);
  if (!choice.branch) {
    const message =
      choice.problem === 'choose_branch' ? 'Choose the branch to work in' : 'You do not work in that branch';
    throw new AppError('NO_BRANCH_ACCESS', message, { reason: choice.problem });
  }
  const branchId = choice.branch.id;
  const token = await withTransaction(db, async (tx) => {
    await recordSignInSuccess(tx, user.id);
    return openSession(tx, limits, client, user.id, branchId);
  });
  return opened(db, limits, token);
}

/**
 * Use case: at a signed-in terminal, hand over to another user (or unlock for the same one) with their PIN.
 * The terminal's session ends and a new one opens at the same branch; a PIN cannot open a session alone.
 */
export async function switchUser(
  db: Queryable,
  limits: AuthLimits,
  limiter: AttemptLimiter,
  current: SessionContext,
  input: SwitchUserRequest,
  client: ClientInfo,
): Promise<OpenedSession> {
  refuseWhileLimited(limiter, client);
  const found = await findUserForSignIn(db, input.username);
  const user = await checkSecret(db, limiter, client, found, found?.pinHash, input.pin);

  const branches = await findUserBranches(db, user.id);
  if (!branches.some((b) => b.id === current.branch.id)) {
    throw new AppError('NO_BRANCH_ACCESS', 'This user does not work in this branch', { reason: 'not_your_branch' });
  }
  const token = await withTransaction(db, async (tx) => {
    await endSession(tx, current.sessionId, 'switched');
    await recordSignInSuccess(tx, user.id);
    return openSession(tx, limits, client, user.id, current.branch.id);
  });
  return opened(db, limits, token);
}

export async function logout(db: Queryable, context: SessionContext): Promise<void> {
  await endSession(db, context.sessionId, 'logout');
}

/**
 * The session a token belongs to, with its lock state. Throws UNAUTHENTICATED for an unknown or ended
 * session (or a deactivated user), SESSION_EXPIRED for one past its idle or absolute limit, ending it.
 */
export async function resolveSession(db: Queryable, limits: AuthLimits, token: string): Promise<SessionContext> {
  const row = await findSessionByTokenHash(db, hashToken(token));
  if (!row || row.endedAt !== null) throw new AppError('UNAUTHENTICATED', 'Sign in first');
  if (!row.user.isActive) {
    await endSession(db, row.id, 'deactivated');
    throw new AppError('UNAUTHENTICATED', 'Sign in first');
  }
  const idleLockMinutes = await readSetting(db, 'security.idle_lock_minutes', row.branch.id);
  const state = sessionState(row, { idleTimeoutMinutes: limits.idleTimeoutMinutes, idleLockMinutes });
  if (state === 'expired') {
    await endSession(db, row.id, 'expired');
    throw new AppError('SESSION_EXPIRED', 'The session timed out; sign in again');
  }
  const { id, username, fullName, qualification, language, calendar, hasPin, mustChangePassword } = row.user;
  const granted = await findGrantedPermissions(db, id);
  return {
    sessionId: row.id,
    csrfToken: row.csrfToken,
    user: { id, username, fullName, qualification, language, calendar, hasPin, mustChangePassword },
    branch: row.branch,
    granted,
    permissions: effectivePermissions(granted, qualification),
    locked: state === 'locked',
    expiresAt: row.expiresAt,
  };
}

/** A request was made: the idle clocks (lock and timeout) start again. */
export async function recordActivity(db: Queryable, context: SessionContext): Promise<void> {
  await touchSession(db, context.sessionId);
}

/** Re-entering the password for a sensitive change; a wrong one counts towards the lockout. */
async function confirmPassword(db: Queryable, userId: string, password: string, field: string): Promise<void> {
  if (await verifySecret(await findPasswordHash(db, userId), password)) return;
  await recordSignInFailure(db, userId, ACCOUNT_LOCKOUT);
  throw new ValidationError('The password is wrong', {
    issues: [{ path: ['body', field], message: 'Wrong password', code: 'custom' }],
  });
}

/**
 * Use case: change one's own password (required after an administrator set it). Every other session of the
 * user ends; this one stays signed in.
 */
export async function changePassword(
  db: Queryable,
  context: SessionContext,
  input: ChangePasswordRequest,
): Promise<SessionResponse> {
  await confirmPassword(db, context.user.id, input.currentPassword, 'currentPassword');
  const passwordHash = await hashSecret(input.newPassword);
  await withTransaction(db, async (tx) => {
    await updatePassword(tx, context.user.id, passwordHash);
    await endOtherSessions(tx, context.user.id, context.sessionId, 'password_changed');
  });
  return describeSession({ ...context, user: { ...context.user, mustChangePassword: false } });
}

/** Use case: set or change one's own PIN, confirmed with the password. */
export async function setPin(db: Queryable, context: SessionContext, input: SetPinRequest): Promise<void> {
  await confirmPassword(db, context.user.id, input.password, 'password');
  await updatePin(db, context.user.id, await hashSecret(input.pin));
}
