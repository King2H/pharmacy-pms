import { act, screen, within } from '@testing-library/react';
import {
  DASHBOARD_TILE_PAGES,
  DASHBOARD_TILES,
  DEFAULT_ROLES,
  dashboardTilesFor,
  type Dashboard,
  type DashboardTile,
} from '@pms/shared';
import { afterEach, vi } from 'vitest';
import { pageAt } from '../../app/navigation.js';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';
import { DASHBOARD_REFRESH_MS } from './queries.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Every tile's figures; `tiles` says which of them the reader sees. */
const dashboard = (tiles: DashboardTile[]): Dashboard => ({
  today: '2026-12-19',
  tiles,
  sales: {
    today: { date: '2026-12-19', netSales: '1250.00', saleCount: 25, average: '50.00' },
    lastWeek: { date: '2026-12-12', netSales: '900.00', saleCount: 20, average: '45.00' },
    ownSalesOnly: false,
  },
  takings: {
    methods: [
      { method: { id: uuid(1), code: 'CASH', nameEn: 'Cash', nameAm: 'ጥሬ ገንዘብ', kind: 'cash' }, net: '1000.00' },
      {
        method: { id: uuid(2), code: 'TELEBIRR', nameEn: 'telebirr', nameAm: null, kind: 'mobile_money' },
        net: '250.00',
      },
    ],
    total: '1250.00',
  },
  openShifts: {
    count: 1,
    shifts: [
      {
        id: uuid(3),
        number: 'B01-SFT-2026-000004',
        user: { id: uuid(4), name: 'Almaz Bekele' },
        drawer: { id: uuid(5), name: 'Front counter' },
        openedAt: '2026-12-19T05:30:00.000Z',
      },
    ],
  },
  dispensingOrders: { toVerify: 2, toPay: 1 },
  lowStock: { products: 7 },
  expiry: { days: 90, near: { lots: 3, value: '420.00' }, expired: { lots: 1, value: '35.00' } },
  countsToReview: { count: 1 },
  pricesToReview: { count: 4 },
  payablesDue: {
    through: '2026-12-25',
    overdue: { count: 2, amount: '3100.00' },
    dueThisWeek: { count: 1, amount: '800.00' },
  },
});

const TITLES: Record<DashboardTile, string> = {
  sales: "Today's sales",
  takings: 'Takings by payment method',
  openShifts: 'Open shifts',
  dispensingOrders: 'Prescriptions waiting',
  lowStock: 'Low stock',
  expiry: 'Expiry',
  countsToReview: 'Stock counts to approve',
  pricesToReview: 'Prices to review',
  payablesDue: 'Supplier invoices due',
};

const tilesShown = () =>
  within(screen.getByRole('region', { name: 'Today at a glance' }))
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);

afterEach(() => {
  vi.useRealTimers();
});

describe('Dashboard', () => {
  it("opens each tile's page from its title, whose rule is the tile's own", () => {
    for (const tile of DASHBOARD_TILES) {
      const { path, permission } = DASHBOARD_TILE_PAGES[tile];
      const rule = pageAt(path).permission;
      expect([...permission].sort(), tile).toEqual(typeof rule === 'string' ? [rule] : [...(rule ?? [])].sort());
    }
  });

  it('shows the owner every tile, with its figures, each linked to its page', async () => {
    const permissions = DEFAULT_ROLES.find((role) => role.code === 'owner')!.permissions;
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions }))),
      on('GET', '/dashboard', ok(dashboard(dashboardTilesFor(permissions)))),
    );
    renderApp('/');
    await screen.findByRole('region', { name: 'Today at a glance' });
    expect(tilesShown()).toEqual(DASHBOARD_TILES.map((tile) => TITLES[tile]));
    for (const tile of DASHBOARD_TILES) {
      expect(screen.getByRole('link', { name: TITLES[tile] }), tile).toHaveAttribute(
        'href',
        DASHBOARD_TILE_PAGES[tile].path,
      );
    }

    const sales = screen.getByRole('listitem', { name: "Today's sales" });
    expect(sales).toHaveTextContent('25 sales · average');
    expect(sales).toHaveTextContent('Same day last week');
    expect(sales).toHaveTextContent('20 sales');
    const takings = screen.getByRole('listitem', { name: 'Takings by payment method' });
    expect(within(takings).getByText('Cash')).toBeInTheDocument();
    expect(within(takings).getByText('telebirr')).toBeInTheDocument();
    const shifts = screen.getByRole('listitem', { name: 'Open shifts' });
    expect(within(shifts).getByRole('link', { name: 'B01-SFT-2026-000004' })).toHaveAttribute(
      'href',
      `/shifts/${uuid(3)}`,
    );
    expect(shifts).toHaveTextContent('Almaz Bekele · Front counter');
    expect(screen.getByRole('listitem', { name: 'Prescriptions waiting' })).toHaveTextContent('2 to verify1 to pay');
    expect(screen.getByRole('listitem', { name: 'Low stock' })).toHaveTextContent(
      '7 products at or below their reorder level',
    );
    const expiry = screen.getByRole('listitem', { name: 'Expiry' });
    expect(expiry).toHaveTextContent('3 lots expiring within 90 days ·');
    expect(expiry).toHaveTextContent('1 expired lot ·');
    expect(screen.getByRole('listitem', { name: 'Stock counts to approve' })).toHaveTextContent(
      '1 count submitted for review',
    );
    expect(screen.getByRole('listitem', { name: 'Prices to review' })).toHaveTextContent(
      '4 products waiting for a price decision',
    );
    const payables = screen.getByRole('listitem', { name: 'Supplier invoices due' });
    expect(payables).toHaveTextContent('2 invoices overdue');
    expect(payables).toHaveTextContent('1 invoice due by');
  });

  it.each([
    ['pharmacist', ['sales', 'openShifts', 'dispensingOrders', 'lowStock', 'expiry', 'countsToReview']],
    ['technician', ['sales', 'openShifts', 'dispensingOrders', 'expiry', 'countsToReview']],
    ['cashier', ['sales', 'openShifts', 'dispensingOrders']],
    ['inventory_manager', ['lowStock', 'expiry', 'countsToReview']],
    ['auditor', ['sales', 'takings', 'openShifts', 'expiry', 'payablesDue']],
  ] as const)('shows the %s only the tiles of the pages the role opens', async (code, expected) => {
    const permissions = DEFAULT_ROLES.find((role) => role.code === code)!.permissions;
    expect(dashboardTilesFor(permissions)).toEqual(expected);
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions }))),
      on('GET', '/dashboard', ok(dashboard(dashboardTilesFor(permissions)))),
    );
    renderApp('/');
    await screen.findByRole('region', { name: 'Today at a glance' });
    expect(tilesShown()).toEqual(expected.map((tile) => TITLES[tile]));
  });

  it("calls a seller's sales their own, and shows no value of a lot without the cost", async () => {
    const data = dashboard(['sales', 'expiry']);
    data.sales!.ownSalesOnly = true;
    data.expiry = { days: 90, near: { lots: 3, value: null }, expired: { lots: 0, value: null } };
    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['pos.sell'] }))), on('GET', '/dashboard', ok(data)));
    renderApp('/');
    await screen.findByRole('region', { name: 'Today at a glance' });
    expect(tilesShown()).toEqual(['Your sales today', 'Expiry']);
    const expiry = screen.getByRole('listitem', { name: 'Expiry' });
    expect(expiry).toHaveTextContent('3 lots expiring within 90 days');
    expect(expiry).not.toHaveTextContent('·');
  });

  it('shows no dashboard to a role with no tile (the administrator)', async () => {
    const permissions = DEFAULT_ROLES.find((role) => role.code === 'administrator')!.permissions;
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions }))),
      on('GET', '/dashboard', ok(dashboard([]))),
    );
    renderApp('/');
    await screen.findByRole('heading', { name: 'Home', level: 1 });
    await vi.waitFor(() => expect(calls.some((call) => call.path === '/dashboard')).toBe(true));
    expect(screen.queryByRole('region', { name: 'Today at a glance' })).not.toBeInTheDocument();
  });

  it('reads the dashboard again every minute while the page is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['purchasing.manage'] }))),
      on('GET', '/dashboard', ok(dashboard(['lowStock']))),
    );
    renderApp('/');
    await screen.findByRole('region', { name: 'Today at a glance' });
    const reads = () => calls.filter((call) => call.path === '/dashboard').length;
    expect(reads()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(DASHBOARD_REFRESH_MS));
    expect(reads()).toBe(2);
    expect(DASHBOARD_REFRESH_MS).toBe(60_000);
  });
});
