import { createHash, randomBytes } from 'node:crypto';
import { effectivePermissions, FULL_SIGN_IN_PERMISSIONS, needsTwoStep } from '@pms/shared';
import type {
  ChangePasswordRequest,
  PreferencesRequest,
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
import { findGrantedPermissions } from '../access/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { readSetting } from '../settings/index.js';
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
  twoStepEnabled,
  updatePassword,
  updatePin,
  updatePreferences,
  type BranchSummary,
  type SecondFactor,
  type SessionRow,
  type SignIn,
  type UserForSignIn,
} from './auth.repository.js';

export interface AuthLimits {
  idleTimeoutMinutes: number;
  absoluteTimeoutHours: number;
}

/** A session waiting for its two-step code or set-up ends after this long. */
export const TWO_STEP_PENDING_MINUTES = 10;

export interface ClientInfo {
  ip: string | undefined;
  userAgent: string | undefined;
}

/** How a refused password or PIN is recorded in the audit trail. */
export interface FailedAttempt {
  action: 'auth.login_failed' | 'auth.switch_failed' | 'approval.failed';
  /** Who was at the terminal: nobody before sign-in; the signed-in user for a switch or an approval. */
  actor: AuditActor;
  username: string;
}

export const actorAt = (userId: string | null, branchId: string | null, client: ClientInfo): AuditActor => ({
  userId,
  branchId,
  ip: client.ip ?? null,
});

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
  signIn: SignIn;
  /** Two-step sign-in still to do; until it is done the session reaches nothing but the two-step routes. */
  secondFactor: SecondFactor | null;
  twoStep: { enabled: boolean; required: boolean; recoveryCodesLeft: number };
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
    signIn: context.signIn,
    secondFactor: context.secondFactor,
    twoStep: context.twoStep,
  };
}

export function refuseWhileLimited(limiter: AttemptLimiter, client: ClientInfo): void {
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
  attempt: FailedAttempt,
): Promise<UserForSignIn> {
  const recordRefusal = (reason: 'account_locked' | 'invalid_credentials', countFailure: boolean) =>
    withTransaction(db, async (tx) => {
      if (countFailure && user) await recordSignInFailure(tx, user.id, ACCOUNT_LOCKOUT);
      await recordAuditEvent(tx, {
        actor: attempt.actor,
        action: attempt.action,
        entityId: user?.id ?? null,
        data: { username: attempt.username, reason },
      });
    });
  if (user && user.lockedForSeconds > 0) {
    await recordRefusal('account_locked', false);
    throw new AppError('ACCOUNT_LOCKED', 'Too many wrong attempts: this account is locked for a while', {
      retryAfterSeconds: user.lockedForSeconds,
    });
  }
  const matches = await verifySecret(storedHash ?? UNKNOWN_USER_HASH, secret);
  if (!user || !storedHash || !matches || !user.isActive) {
    limiter.recordFailure(client.ip ?? 'unknown');
    await recordRefusal('invalid_credentials', Boolean(user && storedHash && !matches));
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
  signIn: SignIn,
  secondFactor: SecondFactor | null,
): Promise<string> {
  const token = randomToken();
  await insertSession(tx, {
    signIn,
    secondFactor,
    pendingMinutes: TWO_STEP_PENDING_MINUTES,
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
  const user = await checkSecret(db, limiter, client, found, found?.passwordHash, input.password, {
    action: 'auth.login_failed',
    actor: actorAt(null, null, client),
    username: input.username,
  });

  const choice = chooseBranch(await findUserBranches(db, user.id), input.branchCode);
  if (!choice.branch) {
    const message =
      choice.problem === 'choose_branch' ? 'Choose the branch to work in' : 'You do not work in that branch';
    throw new AppError('NO_BRANCH_ACCESS', message, { reason: choice.problem });
  }
  const branchId = choice.branch.id;
  const secondFactor = await secondFactorAtSignIn(db, user.id);
  const token = await withTransaction(db, async (tx) => {
    // With two-step sign-in, the sign-in is complete (and audited, and the failures cleared) only after the code.
    if (secondFactor) return openSession(tx, limits, client, user.id, branchId, 'password', secondFactor);
    await recordSignInSuccess(tx, user.id);
    const opened = await openSession(tx, limits, client, user.id, branchId, 'password', null);
    await recordAuditEvent(tx, { actor: actorAt(user.id, branchId, client), action: 'auth.login', entityId: user.id });
    return opened;
  });
  return opened(db, limits, token);
}

/** Whether the right password is enough: `code` when the user set up two-step sign-in, `setup` when it is required. */
async function secondFactorAtSignIn(db: Queryable, userId: string): Promise<SecondFactor | null> {
  if (await twoStepEnabled(db, userId)) return 'code';
  return (await twoStepRequired(db, await findGrantedPermissions(db, userId))) ? 'setup' : null;
}

/** Whether these permissions require two-step sign-in, while the rollout setting is on (#170). */
async function twoStepRequired(db: Queryable, granted: readonly string[]): Promise<boolean> {
  return needsTwoStep(granted) && (await readSetting(db, 'security.two_step_required', null));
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
  const user = await checkSecret(db, limiter, client, found, found?.pinHash, input.pin, {
    action: 'auth.switch_failed',
    actor: actorAt(current.user.id, current.branch.id, client),
    username: input.username,
  });

  const branches = await findUserBranches(db, user.id);
  if (!branches.some((b) => b.id === current.branch.id)) {
    throw new AppError('NO_BRANCH_ACCESS', 'This user does not work in this branch', { reason: 'not_your_branch' });
  }
  // A PIN opens counter work only; unlocking one's own terminal keeps how the session was signed in (#170).
  const signIn = user.id === current.user.id ? current.signIn : 'pin';
  const token = await withTransaction(db, async (tx) => {
    await endSession(tx, current.sessionId, 'switched');
    await recordSignInSuccess(tx, user.id);
    const opened = await openSession(tx, limits, client, user.id, current.branch.id, signIn, null);
    await recordAuditEvent(tx, {
      actor: actorAt(user.id, current.branch.id, client),
      action: 'auth.switch',
      entityId: user.id,
      data: { previousUserId: current.user.id },
    });
    return opened;
  });
  return opened(db, limits, token);
}

export async function logout(db: Queryable, context: SessionContext, client: ClientInfo): Promise<void> {
  await withTransaction(db, async (tx) => {
    await endSession(tx, context.sessionId, 'logout');
    await recordAuditEvent(tx, {
      actor: actorAt(context.user.id, context.branch.id, client),
      action: 'auth.logout',
      entityId: context.user.id,
    });
  });
}

/**
 * The session a token belongs to, with its lock state. Throws UNAUTHENTICATED for an unknown or ended
 * session (or a deactivated user), SESSION_EXPIRED for one past its idle or absolute limit, ending it.
 */
export async function resolveSession(
  db: Queryable,
  limits: AuthLimits,
  token: string | { id: string },
): Promise<SessionContext> {
  const row = await findSessionByTokenHash(db, typeof token === 'string' ? hashToken(token) : token);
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
    permissions: sessionPermissions(effectivePermissions(granted, qualification), row.signIn, row.secondFactor),
    locked: state === 'locked',
    expiresAt: row.expiresAt,
    signIn: row.signIn,
    secondFactor: row.secondFactor,
    twoStep: { ...row.twoStep, required: await twoStepRequired(db, granted) },
  };
}

/** None until two-step sign-in is done; from a PIN switch, counter work only (owner's decision of 2026-12-26). */
function sessionPermissions(
  permissions: PermissionCode[],
  signIn: SignIn,
  secondFactor: SecondFactor | null,
): PermissionCode[] {
  if (secondFactor) return [];
  if (signIn === 'pin')
    return permissions.filter((code) => !(FULL_SIGN_IN_PERMISSIONS as readonly string[]).includes(code));
  return permissions;
}

/** A request was made: the idle clocks (lock and timeout) start again. */
export async function recordActivity(db: Queryable, context: SessionContext): Promise<void> {
  await touchSession(db, context.sessionId);
}

/** Re-entering the password for a sensitive change; a wrong one counts towards the lockout. */
export async function confirmPassword(
  db: Queryable,
  context: SessionContext,
  client: ClientInfo,
  password: string,
  field: string,
): Promise<void> {
  const userId = context.user.id;
  if (await verifySecret(await findPasswordHash(db, userId), password)) return;
  await withTransaction(db, async (tx) => {
    await recordSignInFailure(tx, userId, ACCOUNT_LOCKOUT);
    await recordAuditEvent(tx, {
      actor: actorAt(userId, context.branch.id, client),
      action: 'auth.password_check_failed',
      entityId: userId,
    });
  });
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
  client: ClientInfo,
): Promise<SessionResponse> {
  await confirmPassword(db, context, client, input.currentPassword, 'currentPassword');
  const passwordHash = await hashSecret(input.newPassword);
  await withTransaction(db, async (tx) => {
    await updatePassword(tx, context.user.id, passwordHash);
    await endOtherSessions(tx, context.user.id, context.sessionId, 'password_changed');
    await recordAuditEvent(tx, {
      actor: actorAt(context.user.id, context.branch.id, client),
      action: 'auth.password_changed',
      entityId: context.user.id,
    });
  });
  return describeSession({ ...context, user: { ...context.user, mustChangePassword: false } });
}

/** Use case: set or change one's own PIN, confirmed with the password. */
export async function setPin(
  db: Queryable,
  context: SessionContext,
  input: SetPinRequest,
  client: ClientInfo,
): Promise<void> {
  await confirmPassword(db, context, client, input.password, 'password');
  const pinHash = await hashSecret(input.pin);
  await withTransaction(db, async (tx) => {
    await updatePin(tx, context.user.id, pinHash);
    await recordAuditEvent(tx, {
      actor: actorAt(context.user.id, context.branch.id, client),
      action: 'auth.pin_set',
      entityId: context.user.id,
    });
  });
}

/** Use case: the signed-in user's own language and calendar (any user, no permission needed). */
export async function setPreferences(
  db: Queryable,
  context: SessionContext,
  input: PreferencesRequest,
): Promise<SessionResponse> {
  await updatePreferences(db, context.user.id, input);
  return describeSession({ ...context, user: { ...context.user, ...input } });
}
