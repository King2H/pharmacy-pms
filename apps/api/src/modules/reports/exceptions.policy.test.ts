import { describe, expect, it } from 'vitest';
import { exceptionsByUser, shareOf } from './exceptions.policy.js';
import type { UserFigure, UserSales } from './exceptions.repository.js';

const user = (userId: string, fullName: string, sales: string, saleCount = 1): UserSales => ({
  userId,
  username: userId,
  fullName,
  sales,
  saleCount,
});
const figure = (userId: string, kind: UserFigure['kind'], count: number, amount: string | null): UserFigure => ({
  userId,
  kind,
  count,
  amount,
});

describe('shareOf', () => {
  it('gives a part of the sales in percent to one decimal, and none without sales', () => {
    expect(shareOf('15', '300')).toBe('5.0');
    expect(shareOf('1', '3')).toBe('33.3');
    expect(shareOf('5', '0.00')).toBeNull();
  });
});

describe('exceptionsByUser', () => {
  const limits = { voidShare: 5, discountShare: 10 };

  it("adds up each user's figures by kind, with zeros for the rest and no amount for count-only kinds", () => {
    const { users, totals } = exceptionsByUser(
      [
        figure('a', 'shortage', 2, '7.50'),
        figure('a', 'fefoOverride', 1, null),
        figure('b', 'shortage', 1, '2.50'),
        figure('b', 'void', 1, '5.00'),
      ],
      [user('a', 'Almaz', '1000'), user('b', 'Kebede', '1000')],
      limits,
    );
    expect(users.map((u) => u.user.id)).toEqual(['a', 'b']);
    expect(users[0]!.figures).toMatchObject({
      shortage: { count: 2, amount: '7.50' },
      void: { count: 0, amount: '0.00' },
      fefoOverride: { count: 1, amount: null },
      referenceOverride: { count: 0, amount: null },
    });
    expect(totals.shortage).toEqual({ count: 3, amount: '10.00' });
    expect(totals.void).toEqual({ count: 1, amount: '5.00' });
    expect(totals.fefoOverride).toEqual({ count: 1, amount: null });
  });

  it('flags a share above its limit, not one at it, and puts flagged users first', () => {
    const { users } = exceptionsByUser(
      [
        figure('a', 'void', 1, '50.00'), // 5.0% of 1000: at the limit
        figure('z', 'void', 1, '51.00'), // 5.1%: above
        figure('z', 'discount', 2, '101.00'), // 10.1%: above
      ],
      [user('a', 'Almaz', '1000'), user('z', 'Zewdu', '1000')],
      limits,
    );
    expect(users.map((u) => [u.user.id, u.voidShare, u.discountShare, u.flags])).toEqual([
      ['z', '5.1', '10.1', ['voids', 'discounts']],
      ['a', '5.0', '0.0', []],
    ]);
  });

  it('flags nothing without a limit, or without sales', () => {
    const figures = [figure('a', 'void', 1, '900.00'), figure('b', 'adjustmentAboveLimit', 1, '400.00')];
    const sales = [user('a', 'Almaz', '1000'), user('b', 'Bekele', '0.00', 0)];
    expect(
      exceptionsByUser(figures, sales, { voidShare: null, discountShare: null }).users.map((u) => u.flags),
    ).toEqual([[], []]);
    const { users } = exceptionsByUser(figures, sales, limits);
    expect(users.map((u) => [u.user.id, u.voidShare, u.flags])).toEqual([
      ['a', '90.0', ['voids']],
      ['b', null, []],
    ]);
  });
});
