import { Money, type BatchStatus, type ExpiryAction, type ExpiryTotal } from '@pms/shared';

/**
 * Near-expiry rules (#67, FR-BAT-4). `thresholds` come from `expiry.near_expiry_days`, longest first
 * (e.g. 180, 90, 30 days).
 */

/** The shortest threshold a lot expiring in `daysLeft` days is within; null when none is, or it has expired. */
export function thresholdFor(daysLeft: number, thresholds: readonly number[]): number | null {
  if (daysLeft < 0) return null;
  const within = thresholds.filter((days) => daysLeft <= days);
  return within.length === 0 ? null : Math.min(...within);
}

/**
 * What to do with stock while there is time, by how close it is to expiring:
 * - within the shortest threshold: return it to the supplier, while a return is still accepted;
 * - within a middle threshold: transfer it to a branch that sells more of it (with more than one branch), or promote it;
 * - within the longest only: promote it (sell it first, offer it to regular buyers).
 * With a single threshold both return and promote apply. A blocked or recalled batch is not for sale or transfer:
 * what happens to it is a quarantine decision, so nothing is suggested.
 */
export function suggestedActions(
  daysLeft: number,
  thresholds: readonly number[],
  context: { batchStatus: BatchStatus; branches: number },
): ExpiryAction[] {
  const threshold = thresholdFor(daysLeft, thresholds);
  if (threshold === null || context.batchStatus !== 'ok') return [];
  if (thresholds.length === 1) return ['return', 'promote'];
  if (threshold === Math.min(...thresholds)) return ['return'];
  if (threshold === Math.max(...thresholds)) return ['promote'];
  return context.branches > 1 ? ['transfer', 'promote'] : ['promote'];
}

/** Lots, base units and worth at cost of some lines; the worth only when it may be shown. */
export function total(lines: readonly { quantity: number; value: string }[], withCost: boolean): ExpiryTotal {
  return {
    lots: lines.length,
    quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
    value: withCost ? Money.sum(lines.map((line) => Money.of(line.value))).toFixed(2) : null,
  };
}

/** `count` months as YYYY-MM, starting with the month of `today` (YYYY-MM-DD). */
export function monthsFrom(today: string, count: number): string[] {
  const [year, month] = today.split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, index) => {
    const months = year * 12 + (month - 1) + index;
    return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}`;
  });
}

/**
 * The lots that came within the shortest threshold since the last run: their expiry falls after the window of the
 * last run and no later than today's. After a missed day they are still caught; on a first run, all of them.
 */
export function enteredWindow(expiryDate: string, window: { from: string | null; to: string }): boolean {
  return expiryDate <= window.to && (window.from === null || expiryDate > window.from);
}
