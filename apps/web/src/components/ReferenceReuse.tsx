import type { ApprovalInput } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api.js';
import { errorMessage } from '../lib/errors.js';
import { ApprovalFields, approvalInput, approvalIssues, noApproval, type ApprovalDraft } from './ApprovalFields.js';

/** A payment reference the server found already taken (#122): which, and by which document. */
export interface ReferenceUse {
  reference: string;
  number: string;
}

export function referenceUse(error: unknown): ReferenceUse | null {
  if (!(error instanceof ApiError) || error.code !== 'PAYMENT_REFERENCE_USED') return null;
  const document = error.details.document as { number?: unknown } | undefined;
  return { reference: String(error.details.reference ?? ''), number: String(document?.number ?? '') };
}

/**
 * Taking a payment reference again (#122). Once the server refuses one as already used, a user with
 * payments.reuse_reference may approve it at this terminal; the prompt stays until the form is sent through or reset.
 */
export function useReferenceReuse(error: unknown) {
  const [asked, setAsked] = useState<ReferenceUse | null>(null);
  const [approval, setApproval] = useState<ApprovalDraft>(noApproval);
  const use = referenceUse(error);
  if (use && (use.reference !== asked?.reference || use.number !== asked.number)) setAsked(use);
  return {
    asked,
    approval,
    setApproval,
    /** Whether the form may be sent: no approval asked, or one filled in. */
    complete: asked === null || !Object.values(approvalIssues(approval)).some(Boolean),
    /** What to add to the request. */
    input: (): { referenceApproval?: ApprovalInput } => (asked ? { referenceApproval: approvalInput(approval) } : {}),
    reset: () => {
      setAsked(null);
      setApproval(noApproval);
    },
  };
}

/** A form's failure in words, with an approver's refusal said as a refusal to take the reference again. */
export function reuseErrorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code === 'APPROVAL_FAILED' && typeof error.details.reason === 'string')
    return t(`referenceReuse.refused.${error.details.reason}`, errorMessage(t, error));
  return errorMessage(t, error);
}

export function ReferenceReuseFields({
  reuse,
  checked,
}: {
  reuse: ReturnType<typeof useReferenceReuse>;
  checked: boolean;
}) {
  const { t } = useTranslation();
  if (!reuse.asked) return null;
  return (
    <ApprovalFields
      title={t('referenceReuse.title')}
      explain={t('referenceReuse.explain', { reference: reuse.asked.reference, number: reuse.asked.number })}
      approval={reuse.approval}
      onChange={reuse.setApproval}
      checked={checked}
    />
  );
}
