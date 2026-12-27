import type { TFunction } from 'i18next';
import { ApiError } from './api.js';

const TRANSLATED = new Set([
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'TOO_MANY_ATTEMPTS',
  'NO_BRANCH_ACCESS',
  'SESSION_EXPIRED',
  'NETWORK_ERROR',
  'VALIDATION_FAILED',
  'FORBIDDEN',
  'PRICE_IN_FORCE',
  'UNIT_NOT_SELLABLE',
  'GOODS_RECEIPT_STATUS',
  'GOODS_RECEIPT_NOT_VALID',
  'INVOICE_BALANCE_EXCEEDED',
  'COST_CHANGED',
  'SUPPLIER_PAYMENT_STATUS',
  'SUPPLIER_CREDIT_NOTE_STATUS',
  'GOODS_RECEIPT_WARNINGS',
  'STOCK_TRANSFER_STATUS',
  'BATCH_STATUS',
  'STOCK_TRANSFER_NOT_VALID',
  'INSUFFICIENT_STOCK',
  'APPROVAL_REQUIRED',
  'APPROVAL_FAILED',
  'STOCK_COUNT_STATUS',
  'STOCK_COUNT_OVERLAP',
  'STOCK_COUNT_NOT_VALID',
  'STOCK_COUNT_REVIEWER',
  'CONTROLLED_SIGN_OFF_REQUIRED',
  'SHIFT_NOT_OPEN',
  'LAST_ADMINISTRATOR',
  'LOT_NOT_SELLABLE',
  'PRESCRIPTION_REQUIRED',
  'PRICE_MISSING',
  'PAYMENT_MISMATCH',
  'BELOW_COST',
  'IDEMPOTENCY_KEY_REUSED',
  'SALE_VOIDED',
  'QUALIFICATION_REQUIRED',
  'CREDIT_LIMIT_EXCEEDED',
  'DAY_CLOSED',
  'PRESCRIPTION_STATUS',
  'PRESCRIPTION_BALANCE_EXCEEDED',
  'CONTROLLED_DETAILS_MISSING',
  'VERIFICATION_REQUIRED',
  'COUNTER_MODE',
  'DISPENSING_ORDER_STATUS',
  'LABELS_UNAVAILABLE',
  'ATTACHMENT_LIMIT',
  'PAYLOAD_TOO_LARGE',
  'PAYMENT_REFERENCE_USED',
  'CASH_INSUFFICIENT',
  'EXPENSE_STATUS',
  'CUSTOMER_PAYMENT_STATUS',
  'PAYMENT_EXCEEDS_BALANCE',
  'TAX_CHANGE_DATE',
  'TAX_CHANGE_EXISTS',
  'TAX_CHANGE_STARTED',
  'LATE_ENTRY_TIME',
  'BATCH_NOT_CORRECTABLE',
  'PAPER_SLIP_ENTERED',
  'TWO_STEP_REQUIRED',
  'TWO_STEP_SETUP_REQUIRED',
  'INVALID_TWO_STEP_CODE',
]);

/** TWO_STEP_NOT_ALLOWED says why in `reason` (docs/api-errors.md); each has its own words. */
const TWO_STEP_REASONS = new Set([
  'not_set_up',
  'not_pending',
  'nothing_to_confirm',
  'required',
  'needs_password_sign_in',
  'own_account',
]);

/** A failure, in words for the user (never the server's own message, which is English and may change). */
export function errorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError && error.code === 'TWO_STEP_NOT_ALLOWED') {
    const reason = String(error.details.reason ?? '');
    return TWO_STEP_REASONS.has(reason) ? t(`twoStep.notAllowed.${reason}`) : t('errors.generic');
  }
  if (error instanceof ApiError && TRANSLATED.has(error.code)) {
    const seconds = Number(error.details.retryAfterSeconds ?? 0);
    const document = error.details.document as { number?: unknown } | undefined;
    return t(`errors.${error.code}`, {
      minutes: Math.max(1, Math.ceil(seconds / 60)),
      reference: String(error.details.reference ?? ''),
      number: String(document?.number ?? ''),
      sale: String(error.details.number ?? ''),
      days: String(error.details.maxDays ?? ''),
    });
  }
  return t('errors.generic');
}

/** The server's objection to one field of a VALIDATION_FAILED answer, if any. */
export function fieldIssue(error: unknown, field: string) {
  return error instanceof ApiError ? error.issues.find((issue) => issue.path.includes(field)) : undefined;
}
