import { createHash, randomBytes } from 'node:crypto';
import type {
  ConfirmTwoStepRequest,
  RecoveryCodes,
  RenewRecoveryCodesRequest,
  SessionResponse,
  SetUpTwoStepRequest,
  TurnOffTwoStepRequest,
  TwoStepSetup,
  VerifyTwoStepRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, ValidationError } from '../../lib/errors.js';
import { open, seal } from '../../lib/secretBox.js';
import { base32Encode, matchTotp, newTotpSecret, otpauthUri } from '../../lib/totp.js';
import { recordAuditEvent } from '../audit/index.js';
import { ACCOUNT_LOCKOUT } from './auth.policy.js';
import {
  completeSecondFactor,
  confirmPendingSecret,
  deleteTwoStep,
  endOtherSessions,
  lockedForSeconds,
  lockTwoStep,
  recordAcceptedStep,
  recordSignInFailure,
  recordSignInSuccess,
  replaceRecoveryCodes,
  savePendingSecret,
  useRecoveryCode,
} from './auth.repository.js';
import {
  actorAt,
  confirmPassword,
  describeSession,
  refuseWhileLimited,
  resolveSession,
  type AuthLimits,
  type ClientInfo,
  type SessionContext,
} from './auth.service.js';

/**
 * Two-step sign-in (#170, revised review CA-08): after the password, a code from an authenticator app (TOTP), or
 * one of ten one-time recovery codes. Required for users whose roles grant administration, price or controlled-
 * medicine permissions (`TWO_STEP_PERMISSIONS`); anyone may turn it on. Wrong codes count towards the account's
 * lockout and the computer's rate limit, like wrong passwords.
 */
export interface TwoStepDependencies {
  db: Queryable;
  limits: AuthLimits;
  limiter: AttemptLimiter;
  /** MFA_KEY: the secrets are sealed with it and bound to their user. */
  key: Buffer;
}

/** The name authenticator apps show for the account. */
const ISSUER = 'PMS';
const RECOVERY_CODE_COUNT = 10;
/** 80 random bits each, so a plain SHA-256 of them cannot be searched: no slow hash is needed. */
const RECOVERY_CODE_BYTES = 10;

const hashRecoveryCode = (code: string) => createHash('sha256').update(code).digest();

/** Ten new recovery codes, printed as four groups of four (base32: no 0/O or 1/I to confuse). */
function newRecoveryCodes(): { shown: string[]; hashes: Buffer[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => base32Encode(randomBytes(RECOVERY_CODE_BYTES)));
  return { shown: codes.map((code) => code.match(/.{4}/g)!.join('-')), hashes: codes.map(hashRecoveryCode) };
}

const notAllowed = (reason: string, message: string) => new AppError('TWO_STEP_NOT_ALLOWED', message, { reason });

/** Changes to two-step sign-in need a session signed in with the password, not a PIN switch. */
function refuseFromPin(context: SessionContext): void {
  if (context.signIn === 'pin') {
    throw notAllowed('needs_password_sign_in', 'Sign in with your password to change two-step sign-in');
  }
}

async function refuseWhileLocked(db: Queryable, userId: string): Promise<void> {
  const retryAfterSeconds = await lockedForSeconds(db, userId);
  if (retryAfterSeconds > 0) {
    throw new AppError('ACCOUNT_LOCKED', 'Too many wrong attempts: this account is locked for a while', {
      retryAfterSeconds,
    });
  }
}

/** A wrong, expired or reused code: counted like a wrong password, audited, then refused. */
async function refuseCode(
  deps: TwoStepDependencies,
  context: SessionContext,
  client: ClientInfo,
  reason: 'code' | 'recovery_code',
): Promise<never> {
  deps.limiter.recordFailure(client.ip ?? 'unknown');
  await withTransaction(deps.db, async (tx) => {
    await recordSignInFailure(tx, context.user.id, ACCOUNT_LOCKOUT);
    await recordAuditEvent(tx, {
      actor: actorAt(context.user.id, context.branch.id, client),
      action: 'auth.two_step_failed',
      entityId: context.user.id,
      data: { reason },
    });
  });
  throw new AppError('INVALID_TWO_STEP_CODE', 'The code is wrong, expired or already used');
}

/** The step of a code from the confirmed app, if it is right and later than the last one accepted. */
async function acceptCode(tx: Queryable, key: Buffer, userId: string, code: string): Promise<boolean> {
  const row = await lockTwoStep(tx, userId);
  if (!row?.secret) throw notAllowed('not_set_up', 'Two-step sign-in is not set up');
  const step = matchTotp(open(key, row.secret, userId), code, new Date());
  if (step === null || step <= row.lastStep) return false;
  await recordAcceptedStep(tx, userId, step);
  return true;
}

/** The sign-in is complete: failures cleared, the session given its full time, the sign-in audited. */
async function completeSignIn(
  tx: Queryable,
  deps: TwoStepDependencies,
  context: SessionContext,
  client: ClientInfo,
  twoStep: 'code' | 'recovery_code' | 'set_up',
): Promise<void> {
  await recordSignInSuccess(tx, context.user.id);
  await completeSecondFactor(tx, context.sessionId, deps.limits.absoluteTimeoutHours);
  await recordAuditEvent(tx, {
    actor: actorAt(context.user.id, context.branch.id, client),
    action: 'auth.login',
    entityId: context.user.id,
    data: { twoStep },
  });
}

const reload = async (deps: TwoStepDependencies, context: SessionContext) =>
  describeSession(await resolveSession(deps.db, deps.limits, { id: context.sessionId }));

/** Use case: the second step of a sign-in, with the code from the app or one recovery code. */
export async function verifyTwoStep(
  deps: TwoStepDependencies,
  context: SessionContext,
  input: VerifyTwoStepRequest,
  client: ClientInfo,
): Promise<SessionResponse> {
  if (context.secondFactor !== 'code') throw notAllowed('not_pending', 'No code is waiting for this session');
  refuseWhileLimited(deps.limiter, client);
  await refuseWhileLocked(deps.db, context.user.id);
  const actor = actorAt(context.user.id, context.branch.id, client);
  const accepted = await withTransaction(deps.db, async (tx) => {
    if ('code' in input) {
      if (!(await acceptCode(tx, deps.key, context.user.id, input.code))) return false;
      await completeSignIn(tx, deps, context, client, 'code');
      return true;
    }
    const left = await useRecoveryCode(tx, context.user.id, hashRecoveryCode(input.recoveryCode));
    if (left === null) return false;
    await completeSignIn(tx, deps, context, client, 'recovery_code');
    await recordAuditEvent(tx, { actor, action: 'auth.recovery_code_used', entityId: context.user.id, data: { left } });
    return true;
  });
  if (!accepted) await refuseCode(deps, context, client, 'code' in input ? 'code' : 'recovery_code');
  return reload(deps, context);
}

/**
 * Use case: a new secret for an authenticator app, waiting for a code from it (`confirmTwoStep`). Right after a
 * sign-in that requires it, the password was just given; otherwise it is asked again. The secret is answered once.
 */
export async function setUpTwoStep(
  deps: TwoStepDependencies,
  context: SessionContext,
  input: SetUpTwoStepRequest,
  client: ClientInfo,
): Promise<TwoStepSetup> {
  if (context.secondFactor === 'code') throw new AppError('TWO_STEP_REQUIRED', 'Enter the code from the app first');
  if (context.secondFactor === null) {
    refuseFromPin(context);
    if (input.password === undefined) {
      throw new ValidationError('Enter your password', {
        issues: [{ path: ['body', 'password'], message: 'Required', code: 'custom' }],
      });
    }
    await confirmPassword(deps.db, context, client, input.password, 'password');
  }
  const secret = newTotpSecret();
  await savePendingSecret(deps.db, context.user.id, seal(deps.key, secret, context.user.id));
  return { secret: base32Encode(secret), uri: otpauthUri(secret, ISSUER, context.user.username) };
}

/**
 * Use case: a code from the new app confirms it. The app replaces any earlier one, every other session of the user
 * ends, and ten new recovery codes are answered, only this once. Right after sign-in, the session opens.
 */
export async function confirmTwoStep(
  deps: TwoStepDependencies,
  context: SessionContext,
  input: ConfirmTwoStepRequest,
  client: ClientInfo,
): Promise<RecoveryCodes & { session: SessionResponse }> {
  if (context.secondFactor === 'code') throw new AppError('TWO_STEP_REQUIRED', 'Enter the code from the app first');
  if (context.secondFactor === null) refuseFromPin(context);
  refuseWhileLimited(deps.limiter, client);
  await refuseWhileLocked(deps.db, context.user.id);
  const userId = context.user.id;
  const codes = await withTransaction(deps.db, async (tx) => {
    const row = await lockTwoStep(tx, userId);
    if (!row?.pendingSecret) throw notAllowed('nothing_to_confirm', 'Start setting up two-step sign-in first');
    const step = matchTotp(open(deps.key, row.pendingSecret, userId), input.code, new Date());
    if (step === null) return null;
    await confirmPendingSecret(tx, userId, step);
    const codes = newRecoveryCodes();
    await replaceRecoveryCodes(tx, userId, codes.hashes);
    await endOtherSessions(tx, userId, context.sessionId, 'two_step_changed');
    if (context.secondFactor === 'setup') await completeSignIn(tx, deps, context, client, 'set_up');
    await recordAuditEvent(tx, {
      actor: actorAt(userId, context.branch.id, client),
      action: 'auth.two_step_set_up',
      entityId: userId,
      data: { replaced: row.secret !== null },
    });
    return codes.shown;
  });
  if (!codes) return refuseCode(deps, context, client, 'code');
  return { recoveryCodes: codes, session: await reload(deps, context) };
}

/** Use case: turn off one's own two-step sign-in, with the password and a code; not when the roles require it. */
export async function turnOffTwoStep(
  deps: TwoStepDependencies,
  context: SessionContext,
  input: TurnOffTwoStepRequest,
  client: ClientInfo,
): Promise<SessionResponse> {
  refuseFromPin(context);
  if (context.twoStep.required) {
    throw notAllowed('required', 'Your roles require two-step sign-in: it cannot be turned off');
  }
  refuseWhileLimited(deps.limiter, client);
  await confirmPassword(deps.db, context, client, input.password, 'password');
  const userId = context.user.id;
  const accepted = await withTransaction(deps.db, async (tx) => {
    if (!(await acceptCode(tx, deps.key, userId, input.code))) return false;
    await deleteTwoStep(tx, userId);
    await recordAuditEvent(tx, {
      actor: actorAt(userId, context.branch.id, client),
      action: 'auth.two_step_turned_off',
      entityId: userId,
    });
    return true;
  });
  if (!accepted) await refuseCode(deps, context, client, 'code');
  return reload(deps, context);
}

/** Use case: ten new recovery codes replace the old ones (all used, or lost), confirmed with the password. */
export async function renewRecoveryCodes(
  deps: TwoStepDependencies,
  context: SessionContext,
  input: RenewRecoveryCodesRequest,
  client: ClientInfo,
): Promise<RecoveryCodes> {
  refuseFromPin(context);
  if (!context.twoStep.enabled) throw notAllowed('not_set_up', 'Two-step sign-in is not set up');
  await confirmPassword(deps.db, context, client, input.password, 'password');
  const codes = newRecoveryCodes();
  await withTransaction(deps.db, async (tx) => {
    await replaceRecoveryCodes(tx, context.user.id, codes.hashes);
    await recordAuditEvent(tx, {
      actor: actorAt(context.user.id, context.branch.id, client),
      action: 'auth.recovery_codes_renewed',
      entityId: context.user.id,
    });
  });
  return { recoveryCodes: codes.shown };
}
