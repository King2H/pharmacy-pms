import { describe, expect, it } from 'vitest';
import { allocate, type CandidateLot } from './fefo.policy.js';

const TODAY = '2026-12-11';
const shelf = { kind: 'sellable' as const };
const lot = (lotId: string, quantity: number, expiryDate: string, more: Partial<CandidateLot> = {}): CandidateLot => ({
  lotId,
  locationId: 'shelf',
  location: shelf,
  expiryDate,
  batchStatus: 'ok',
  receivedAt: '2026-01-01T08:00:00Z',
  quantity,
  unitCost: '1.0000',
  ...more,
});
const taken = (result: ReturnType<typeof allocate>) =>
  result.ok ? result.allocations.map((a) => `${a.lotId}@${a.locationId}:${a.quantity}`) : result;

describe('FEFO allocation', () => {
  it('takes the first to expire first, splitting across lots, at each lot’s cost', () => {
    const lots = [lot('late', 50, '2028-01-31', { unitCost: '2.0000' }), lot('soon', 10, '2027-03-31')];
    expect(taken(allocate(lots, 4, TODAY))).toEqual(['soon@shelf:4']);
    const split = allocate(lots, 25, TODAY);
    expect(split).toMatchObject({
      ok: true,
      overridden: false,
      allocations: [
        { lotId: 'soon', quantity: 10, unitCost: '1.0000' },
        { lotId: 'late', quantity: 15, unitCost: '2.0000' },
      ],
    });
    expect(taken(allocate(lots, 60, TODAY))).toEqual(['soon@shelf:10', 'late@shelf:50']);
  });

  it('breaks a tie on expiry by the oldest arrival, then by lot and location', () => {
    const lots = [
      lot('b', 5, '2027-03-31', { receivedAt: '2026-05-01T08:00:00Z' }),
      lot('a', 5, '2027-03-31', { receivedAt: '2026-06-01T08:00:00Z' }),
      lot('c', 5, '2027-03-31', { receivedAt: '2026-05-01T08:00:00Z', locationId: 'counter' }),
      lot('c', 5, '2027-03-31', { receivedAt: '2026-05-01T08:00:00Z', locationId: 'back' }),
    ];
    expect(taken(allocate(lots, 20, TODAY))).toEqual(['b@shelf:5', 'c@back:5', 'c@counter:5', 'a@shelf:5']);
  });

  it('never takes expired, recalled, blocked, quarantined or store stock, however near its expiry', () => {
    const lots = [
      lot('expired', 9, '2026-12-10'),
      lot('recalled', 9, '2027-01-31', { batchStatus: 'recalled' }),
      lot('blocked', 9, '2027-01-31', { batchStatus: 'blocked' }),
      lot('held', 9, '2027-01-31', { locationId: 'quarantine', location: { kind: 'quarantine' } }),
      lot('store', 9, '2027-01-31', { locationId: 'store', location: { kind: 'store' } }),
      lot('good', 3, '2029-01-31'),
    ];
    expect(taken(allocate(lots, 3, TODAY))).toEqual(['good@shelf:3']);
    expect(allocate(lots, 4, TODAY)).toEqual({ ok: false, problem: 'insufficient', available: 3 });
    // Good through its expiry date.
    expect(taken(allocate([lot('today', 2, TODAY)], 2, TODAY))).toEqual(['today@shelf:2']);
    expect(allocate([], 1, TODAY)).toEqual({ ok: false, problem: 'insufficient', available: 0 });
  });

  it('takes a chosen sellable lot first and the rest by FEFO, as an override unless FEFO picks it anyway', () => {
    const lots = [lot('soon', 10, '2027-03-31'), lot('opened', 4, '2028-01-31'), lot('late', 20, '2029-01-31')];
    const chosen = allocate(lots, 6, TODAY, { lotId: 'opened', locationId: 'shelf' });
    expect(taken(chosen)).toEqual(['opened@shelf:4', 'soon@shelf:2']);
    expect(chosen).toMatchObject({ overridden: true, fefoFirst: { lotId: 'soon', locationId: 'shelf', quantity: 1 } });
    const same = allocate(lots, 2, TODAY, { lotId: 'soon', locationId: 'shelf' });
    expect(same).toMatchObject({ ok: true, overridden: false });
    expect(taken(same)).toEqual(['soon@shelf:2']);
  });

  it('refuses a chosen lot that cannot be sold or holds nothing there, before any shortfall', () => {
    const lots = [
      lot('good', 1, '2029-01-31'),
      lot('expired', 9, '2026-01-31'),
      lot('blocked', 9, '2027-01-31', { batchStatus: 'blocked' }),
      lot('recalled', 9, '2027-01-31', { batchStatus: 'recalled' }),
      lot('held', 9, '2027-01-31', { locationId: 'quarantine', location: { kind: 'quarantine' } }),
      lot('store', 9, '2027-01-31', { locationId: 'store', location: { kind: 'store' } }),
      lot('empty', 0, '2027-01-31'),
    ];
    const refusal = (lotId: string, locationId = 'shelf') => allocate(lots, 5, TODAY, { lotId, locationId });
    expect(refusal('expired')).toEqual({ ok: false, problem: 'chosen_lot_not_sellable', restriction: 'expired' });
    expect(refusal('blocked')).toMatchObject({ restriction: 'blocked' });
    expect(refusal('recalled')).toMatchObject({ restriction: 'recalled' });
    expect(refusal('held', 'quarantine')).toMatchObject({ restriction: 'quarantined' });
    expect(refusal('store', 'store')).toMatchObject({ restriction: 'not_sellable_location' });
    expect(refusal('empty')).toEqual({ ok: false, problem: 'chosen_lot_missing' });
    expect(refusal('good', 'store')).toEqual({ ok: false, problem: 'chosen_lot_missing' });
    expect(refusal('good')).toEqual({ ok: false, problem: 'insufficient', available: 1 });
  });

  it('allocates whole base units only', () => {
    for (const quantity of [0, -1, 1.5]) expect(() => allocate([], quantity, TODAY)).toThrow('whole number');
  });

  it('does not sell lots expiring within the blocking days (expiry.sale_block_days), chosen or not', () => {
    const lots = [lot('soon', 10, '2026-12-31'), lot('later', 10, '2027-06-30')];
    expect(taken(allocate(lots, 15, TODAY, undefined, 30))).toEqual({
      ok: false,
      problem: 'insufficient',
      available: 10,
    });
    expect(taken(allocate(lots, 5, TODAY, undefined, 30))).toEqual(['later@shelf:5']);
    expect(allocate(lots, 1, TODAY, { lotId: 'soon', locationId: 'shelf' }, 30)).toEqual({
      ok: false,
      problem: 'chosen_lot_not_sellable',
      restriction: 'near_expiry',
    });
    // 2026-12-31 is 20 days away: blocking 20 days still sells it.
    expect(taken(allocate(lots, 5, TODAY, undefined, 20))).toEqual(['soon@shelf:5']);
  });
});
