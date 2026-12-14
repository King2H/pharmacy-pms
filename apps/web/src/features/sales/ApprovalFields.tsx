import type { ApprovalInput } from '@pms/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** What the approver types: who, their PIN or password, and why. */
export interface ApprovalDraft {
  username: string;
  secretKind: 'pin' | 'password';
  secret: string;
  reason: string;
}

export const noApproval: ApprovalDraft = { username: '', secretKind: 'pin', secret: '', reason: '' };

/** Which fields are still missing; the server checks the rest. */
export const approvalIssues = (approval: ApprovalDraft) => ({
  username: approval.username.trim() === '',
  secret: approval.secret === '',
  reason: approval.reason.trim().length < 3,
});

export const approvalInput = (approval: ApprovalDraft): ApprovalInput => ({
  username: approval.username.trim(),
  [approval.secretKind]: approval.secret,
  reason: approval.reason.trim(),
});

/**
 * The approval prompt (ADR-0007): a second user with the permission asked for approves at this terminal, with their
 * username and PIN or password, and says why. Shared by the counter's discounts (#89) and voids (#92).
 */
export function ApprovalFields({
  title,
  explain,
  approval,
  onChange,
  checked,
}: {
  title: string;
  explain: ReactNode;
  approval: ApprovalDraft;
  onChange: (approval: ApprovalDraft) => void;
  checked: boolean;
}) {
  const { t } = useTranslation();
  const issues = approvalIssues(approval);
  return (
    <fieldset className="approval">
      <legend>{title}</legend>
      <p className="muted">{explain}</p>
      <label>
        {t('adjustments.approver')}
        <input
          autoComplete="off"
          value={approval.username}
          aria-invalid={checked && issues.username}
          onChange={(event) => onChange({ ...approval, username: event.target.value })}
        />
      </label>
      <label>
        {t('adjustments.secretKind')}
        <select
          value={approval.secretKind}
          onChange={(event) =>
            onChange({ ...approval, secretKind: event.target.value as 'pin' | 'password', secret: '' })
          }
        >
          <option value="pin">{t('adjustments.pin')}</option>
          <option value="password">{t('adjustments.password')}</option>
        </select>
      </label>
      <label>
        {t(approval.secretKind === 'pin' ? 'adjustments.approverPin' : 'adjustments.approverPassword')}
        <input
          type="password"
          autoComplete="off"
          inputMode={approval.secretKind === 'pin' ? 'numeric' : undefined}
          value={approval.secret}
          aria-invalid={checked && issues.secret}
          onChange={(event) => onChange({ ...approval, secret: event.target.value })}
        />
      </label>
      <label>
        {t('adjustments.approvalReason')}
        <input
          value={approval.reason}
          aria-invalid={checked && issues.reason}
          onChange={(event) => onChange({ ...approval, reason: event.target.value })}
        />
      </label>
    </fieldset>
  );
}
