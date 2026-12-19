import { describe, expect, it } from 'vitest';
import { dashboardTilesFor } from './dashboard.js';

describe('dashboard tiles', () => {
  it('shows a tile to whoever may open its page, in order', () => {
    expect(dashboardTilesFor([])).toEqual([]);
    expect(dashboardTilesFor(['pos.sell', 'shift.own'])).toEqual(['sales', 'openShifts', 'dispensingOrders']);
    expect(dashboardTilesFor(['reports.all'])).toEqual(['sales', 'takings', 'openShifts', 'expiry', 'payablesDue']);
    expect(dashboardTilesFor(['purchasing.manage', 'prices.change'])).toEqual(['lowStock', 'pricesToReview']);
  });
});
