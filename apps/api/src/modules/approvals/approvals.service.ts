import { effectivePermissions, type ApprovalInput, type PermissionCode, type Qualification } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError } from '../../lib/errors.js';
import { withTransaction } from '../../db/tx.js';
import { findAdjustmentLimit, findDiscountLimit, findGrantedPermissions } from '../access/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { checkSecret, type ClientInfo, findUserForSignIn, recordSignInSuccess } from '../auth/index.js';
import { findQualification, insertApproval, worksInBranch } from './approvals.repository.js';

/** The terminal an approval is typed at: its failures count toward that computer's limit, like a sign-in. */
export type ApprovalClient = ClientInfo;

export type ApprovalRefusal = 'same_user' | 'invalid_credentials' | 'not_permitted';

function refusal(reason: ApprovalRefusal, message: string): AppError {
  return new AppError('APPROVAL_FAILED', message, { reason });
}

export interface VerifiedApproval {
  approverId: string;
  permission: PermissionCode;
  reason: string;
}

/**
 * The approval primitive (#19): checks that a second user approves an action the requester may not take
 * alone. The approver types their username and PIN or password at the same terminal. Refused
 * (APPROVAL_FAILED, `details.reason`) when the approver is the requester (`same_user`), the credentials are
 * wrong or the account inactive (`invalid_credentials`; counted toward the lockout like a sign-in), or the
 * approver may not use `permission` at `branchId`, or `covers` says the approver's own limit does not cover the
 * action (`not_permitted`).
 *
 * Runs on the database, not in the caller's transaction, so failed attempts are counted even when the caller
 * rolls back. The caller then stores the approval with `recordApproval` in its own transaction, with the
 * action it allowed.
 */
export async function verifyApproval(
  db: Queryable,
  limiter: AttemptLimiter,
  client: ClientInfo,
  request: {
    requesterId: string;
    branchId: string;
    permission: PermissionCode;
    input: ApprovalInput;
    /** Whether the approver's own limit covers the action; without it, the permission is enough. */
    covers?: (approverId: string) => Promise<boolean>;
  },
): Promise<VerifiedApproval> {
  const { input } = request;
  const actor: AuditActor = { userId: request.requesterId, branchId: request.branchId, ip: client.ip ?? null };
  // Refusals other than wrong credentials (which checkSecret records) are recorded here.
  const refuse = async (reason: ApprovalRefusal, approverId: string | null, message: string): Promise<never> => {
    await withTransaction(db, (tx) =>
      recordAuditEvent(tx, {
        actor,
        action: 'approval.failed',
        entityId: approverId,
        data: { username: input.username, permission: request.permission, reason },
      }),
    );
    throw refusal(reason, message);
  };
  const user = await findUserForSignIn(db, input.username);
  if (user?.id === request.requesterId) await refuse('same_user', user.id, 'Someone else must approve this');
  const storedHash = input.pin !== undefined ? user?.pinHash : user?.passwordHash;
  try {
    await checkSecret(db, limiter, client, user, storedHash, input.pin ?? input.password ?? '', {
      action: 'approval.failed',
      actor,
      username: input.username,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'INVALID_CREDENTIALS') {
      throw refusal('invalid_credentials', 'Wrong approver username, PIN or password');
    }
    throw error;
  }
  const approverId = (user as NonNullable<typeof user>).id;
  await recordSignInSuccess(db, approverId);
  const permissions = effectivePermissions(
    await findGrantedPermissions(db, approverId),
    (await findQualification(db, approverId)) as Qualification,
  );
  if (
    !permissions.includes(request.permission) ||
    !(await worksInBranch(db, approverId, request.branchId)) ||
    (request.covers && !(await request.covers(approverId)))
  ) {
    await refuse('not_permitted', approverId, 'The approver may not approve this here');
  }
  return { approverId, permission: request.permission, reason: input.reason };
}

/**
 * Stores a verified approval with what it allowed, and records it in the audit trail; call it in the
 * transaction of the approved action.
 */
export async function recordApproval(
  tx: Queryable,
  approval: VerifiedApproval,
  context: {
    requesterId: string;
    branchId: string;
    subject?: { type: string; id: string | null };
    details?: Record<string, unknown>;
    ip?: string | null;
  },
): Promise<string> {
  const approvalId = await insertApproval(tx, {
    branchId: context.branchId,
    permission: approval.permission,
    requestedBy: context.requesterId,
    approvedBy: approval.approverId,
    reason: approval.reason,
    subjectType: context.subject?.type ?? null,
    subjectId: context.subject?.id ?? null,
    details: context.details ?? {},
  });
  await recordAuditEvent(tx, {
    actor: { userId: context.requesterId, branchId: context.branchId, ip: context.ip ?? null },
    action: 'approval.granted',
    entityId: approval.approverId,
    data: {
      approvalId,
      permission: approval.permission,
      reason: approval.reason,
      subjectType: context.subject?.type ?? null,
      subjectId: context.subject?.id ?? null,
    },
  });
  return approvalId;
}

/**
 * The value at cost of a stock adjustment the user may post without approval (#65): the highest limit of their
 * active roles that grant inventory.adjust; null is no limit. A user none of whose roles grants it has 0.
 */
export async function adjustmentLimit(db: Queryable, userId: string): Promise<string | null> {
  const limit = await findAdjustmentLimit(db, userId);
  return limit === undefined ? '0' : limit;
}

/**
 * The share of a line's price the user may take off at the counter without approval, in percent (#89): the highest
 * limit of their active roles that grant pos.discount; null is no limit. A user none of whose roles grants it has 0.
 */
export async function discountLimit(db: Queryable, userId: string): Promise<string | null> {
  const limit = await findDiscountLimit(db, userId);
  return limit === undefined ? '0' : limit;
}
