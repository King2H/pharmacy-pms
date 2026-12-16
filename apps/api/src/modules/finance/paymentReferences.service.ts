import { paymentReferenceKey, type ApprovalInput } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError } from '../../lib/errors.js';
import { recordApproval, verifyApproval, type ApprovalClient, type VerifiedApproval } from '../approvals/index.js';
import {
  findReferenceUse,
  insertPaymentReferences,
  lockReference,
  type ReferenceDocumentType,
} from './paymentReferences.repository.js';

/**
 * Payment references (#122): a transaction id is taken once in its scope (a counter payment method, shared by sales
 * and refunds, or a method of paying out: supplier payments and expenses), compared without case or spacing, voided documents included. Taking
 * one again needs a manager's approval, recorded with the reference.
 */
export const REFERENCE_OVERRIDE_PERMISSION = 'payments.reuse_reference';

export const methodScope = (methodId: string) => `method:${methodId}`;
/** Money paid out (supplier payments and expenses, #127) by a method: one cheque or transfer pays one creditor. */
export const paidScope = (method: string) => `paid:${method}`;

/** A reference a document is about to take, and the request field it came in. */
export interface ReferenceClaim {
  scope: string;
  reference: string;
  path: (string | number)[];
}

function referenceUsed(claim: ReferenceClaim, use: { documentType: string; documentNumber: string }): AppError {
  return new AppError('PAYMENT_REFERENCE_USED', `This reference was already used by ${use.documentNumber}`, {
    reference: claim.reference,
    field: ['body', ...claim.path],
    document: { type: use.documentType, number: use.documentNumber },
    permission: REFERENCE_OVERRIDE_PERMISSION,
  });
}

export interface ReuseContext {
  limiter: AttemptLimiter;
  client: ApprovalClient;
  requesterId: string;
  branchId: string;
}

/**
 * Before the document's transaction: a reference already taken is refused unless a user with
 * payments.reuse_reference approves taking it again, verified like any approval. Answers the approval, if one was
 * needed. The transaction checks again (`claimReferences`): another document may take a reference meanwhile.
 */
export async function approveReferenceReuse(
  db: Queryable,
  context: ReuseContext,
  claims: readonly ReferenceClaim[],
  approval: ApprovalInput | undefined,
): Promise<VerifiedApproval | null> {
  for (const claim of claims) {
    const use = await findReferenceUse(db, claim.scope, paymentReferenceKey(claim.reference));
    if (!use) continue;
    if (!approval) throw referenceUsed(claim, use);
    return verifyApproval(db, context.limiter, context.client, {
      requesterId: context.requesterId,
      branchId: context.branchId,
      permission: REFERENCE_OVERRIDE_PERMISSION,
      input: approval,
    });
  }
  return null;
}

/**
 * In the document's transaction, once it has its number: takes its references. One already taken is refused
 * unless `override` approves it; the approval is recorded with the document, once.
 */
export async function claimReferences(
  tx: Queryable,
  claims: readonly ReferenceClaim[],
  document: { type: ReferenceDocumentType; id: string; number: string },
  override: { approval: VerifiedApproval | null; requesterId: string; branchId: string; ip: string | null },
): Promise<void> {
  const keyed = claims
    .map((claim) => ({ claim, key: paymentReferenceKey(claim.reference) }))
    .sort((a, b) => `${a.claim.scope} ${a.key}`.localeCompare(`${b.claim.scope} ${b.key}`));
  const reused: (typeof keyed)[number][] = [];
  for (const entry of keyed) {
    await lockReference(tx, entry.claim.scope, entry.key);
    const use = await findReferenceUse(tx, entry.claim.scope, entry.key);
    if (use && !override.approval) throw referenceUsed(entry.claim, use);
    if (use) reused.push(entry);
  }
  const approvalId =
    reused.length > 0 && override.approval
      ? await recordApproval(tx, override.approval, {
          requesterId: override.requesterId,
          branchId: override.branchId,
          subject: { type: document.type, id: document.id },
          details: { number: document.number, references: reused.map(({ claim }) => claim.reference) },
          ip: override.ip,
        })
      : null;
  await insertPaymentReferences(
    tx,
    keyed.map(({ claim, key }) => ({
      scope: claim.scope,
      reference: claim.reference,
      key,
      documentType: document.type,
      documentId: document.id,
      documentNumber: document.number,
      approvalId: reused.some((entry) => entry.claim === claim) ? approvalId : null,
    })),
  );
}
