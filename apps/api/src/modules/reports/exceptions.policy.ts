import {
  EXCEPTION_KINDS,
  Money,
  type ExceptionFigure,
  type ExceptionFlag,
  type ExceptionKind,
  type ExceptionsUser,
} from '@pms/shared';
import type { UserFigure, UserSales } from './exceptions.repository.js';

type Figures = Record<ExceptionKind, ExceptionFigure>;

/** Kinds with no amount: the count is the figure. */
const COUNT_ONLY: ReadonlySet<ExceptionKind> = new Set(['fefoOverride', 'referenceOverride']);

const none = (): Figures =>
  Object.fromEntries(
    EXCEPTION_KINDS.map((kind) => [kind, { count: 0, amount: COUNT_ONLY.has(kind) ? null : '0.00' }]),
  ) as Figures;

/** A part of the sales, in percent to one decimal; none without sales. */
export function shareOf(part: string, sales: string): string | null {
  const whole = Money.of(sales);
  return whole.isZero() ? null : Money.of(part).times(100).dividedBy(whole.toFixed(2)).toFixed(1);
}

/** Above the limit, in percent; no limit, or no share, flags nothing. */
const above = (share: string | null, limit: number | null) =>
  share !== null && limit !== null && Money.of(share).greaterThan(Money.of(limit));

/**
 * The exceptions report's users (#138): each user's figures by kind, their voids and discounts as a share of what
 * they rang up, and a flag where a share is above its limit. Flagged users first, then by name; the totals add up
 * the users.
 */
export function exceptionsByUser(
  figures: readonly UserFigure[],
  sales: readonly UserSales[],
  limits: { voidShare: number | null; discountShare: number | null },
): { users: ExceptionsUser[]; totals: Figures } {
  const totals = none();
  const byUser = new Map<string, Figures>();
  for (const figure of figures) {
    const own = byUser.get(figure.userId) ?? none();
    byUser.set(figure.userId, own);
    for (const into of [own, totals]) {
      const current = into[figure.kind];
      into[figure.kind] = {
        count: current.count + figure.count,
        amount:
          current.amount === null
            ? null
            : Money.of(current.amount)
                .plus(Money.of(figure.amount ?? '0'))
                .toFixed(2),
      };
    }
  }
  const users = sales
    .filter((s) => byUser.has(s.userId))
    .map((s): ExceptionsUser => {
      const own = byUser.get(s.userId) as Figures;
      const voidShare = shareOf(own.void.amount ?? '0', s.sales);
      const discountShare = shareOf(own.discount.amount ?? '0', s.sales);
      const flags: ExceptionFlag[] = [];
      if (above(voidShare, limits.voidShare)) flags.push('voids');
      if (above(discountShare, limits.discountShare)) flags.push('discounts');
      return {
        user: { id: s.userId, username: s.username, fullName: s.fullName },
        sales: s.sales,
        saleCount: s.saleCount,
        figures: own,
        voidShare,
        discountShare,
        flags,
      };
    })
    .sort(
      (a, b) =>
        Number(b.flags.length > 0) - Number(a.flags.length > 0) || a.user.fullName.localeCompare(b.user.fullName),
    );
  return { users, totals };
}
