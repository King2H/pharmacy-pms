import type { PermissionCode, StockCountStatus } from '@pms/shared';
import { AppError } from '../../lib/errors.js';

export type StockCountAction = 'count' | 'submit' | 'reopen' | 'sign_off' | 'post' | 'cancel';

const ALLOWED: Record<StockCountAction, readonly StockCountStatus[]> = {
  count: ['open'],
  submit: ['open'],
  reopen: ['submitted'],
  sign_off: ['submitted'],
  post: ['submitted'],
  cancel: ['open', 'submitted'],
};

/** Counting happens while open; a submitted count is reviewed (sent back, or posted); a finished one never changes. */
export function assertCanCount(action: StockCountAction, status: StockCountStatus): void {
  if (!ALLOWED[action].includes(status)) {
    const done = {
      count: 'counted',
      submit: 'submitted',
      reopen: 'reopened',
      sign_off: 'signed off',
      post: 'posted',
      cancel: 'cancelled',
    };
    throw new AppError('STOCK_COUNT_STATUS', `A ${status} stock count cannot be ${done[action]}`, { status, action });
  }
}

/**
 * Cancelling a count that is being reviewed is a reviewer's decision (inventory.adjust_approve): otherwise a counter
 * could withdraw a count whose variances they would rather nobody saw.
 */
export function assertMayCancel(status: StockCountStatus, permissions: readonly PermissionCode[]): void {
  if (status === 'submitted' && !permissions.includes('inventory.adjust_approve')) {
    throw new AppError('FORBIDDEN', 'Only a reviewer cancels a count that is being reviewed', {
      permission: 'inventory.adjust_approve',
    });
  }
}

/** Nobody reviews their own count (Phase 1 §4.3): not who started it, nor anyone who counted a line of it. */
export function assertMayReview(reviewerId: string, startedBy: string, counterIds: readonly string[]): void {
  if (reviewerId === startedBy || counterIds.includes(reviewerId)) {
    throw new AppError('STOCK_COUNT_REVIEWER', 'Someone who started or counted this count cannot post it');
  }
}

/**
 * Blind counting: expected quantities (and so variances) are shown only once counting is finished, and only to
 * those who review counts, read stock reports or sign off controlled medicines (#114), never to someone who is still
 * counting.
 */
export const maySeeExpected = (status: StockCountStatus, permissions: readonly PermissionCode[]): boolean =>
  status !== 'open' &&
  (permissions.includes('inventory.adjust_approve') ||
    permissions.includes('reports.stock') ||
    permissions.includes('rx.controlled'));

/**
 * Controlled medicines in a count (R4, #114): a pharmacist signs them off before the count is posted, someone who
 * neither started nor counted it, with a note whenever a controlled line differs from the ledger.
 */
export function controlledSignOffProblem(input: {
  signerId: string;
  startedBy: string;
  counterIds: readonly string[];
  controlledLines: number;
  controlledVariances: number;
  note: string | null;
}): { code: 'STOCK_COUNT_REVIEWER' | 'NOTHING_CONTROLLED' | 'NOTE_REQUIRED'; message: string } | null {
  if (input.controlledLines === 0) {
    return { code: 'NOTHING_CONTROLLED', message: 'This count has no controlled medicine to sign off' };
  }
  if (input.signerId === input.startedBy || input.counterIds.includes(input.signerId)) {
    return { code: 'STOCK_COUNT_REVIEWER', message: 'Someone who started or counted this count cannot sign it off' };
  }
  if (input.controlledVariances > 0 && input.note === null) {
    return {
      code: 'NOTE_REQUIRED',
      message: 'A controlled medicine differs from the ledger: say why before signing it off',
    };
  }
  return null;
}

/** A full count covers every product at every location; anything narrower is a cycle count. */
export const countKind = (scope: { locationId: string | null; categoryId: string | null; products: number }) =>
  scope.locationId === null && scope.categoryId === null && scope.products === 0 ? 'full' : 'cycle';

export interface PostingFacts {
  /** Base units counted. */
  counted: number;
  /** What the ledger held when the line was counted: today's balance less the movements since. */
  expected: number;
  /** Today's balance. */
  balance: number;
}

/**
 * The movement that makes the ledger agree with the count, reconciling what moved since the line was counted: the
 * variance, applied to today's balance. If stock left since then that the count says was not there, the count is
 * out of date: the balance would go below zero, so the line is counted again instead.
 */
export function countMovement(line: PostingFacts): { variance: number } | { problem: string } {
  const variance = line.counted - line.expected;
  if (line.balance + variance < 0) {
    return { problem: 'More left since it was counted than the count found: count it again' };
  }
  return { variance };
}
