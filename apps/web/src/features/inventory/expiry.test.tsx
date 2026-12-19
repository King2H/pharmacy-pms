import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Alert, ExpiryCalendarResponse, ExpiryLine, ExpiryReportResponse } from '@pms/shared';
import { vi } from 'vitest';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));

const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const dispensary = { id: uuid(5), nameEn: 'Dispensary', nameAm: 'ማከፋፈያ', kind: 'sellable' as const };
const quarantine = { id: uuid(7), nameEn: 'Quarantine', nameAm: 'ማቆያ', kind: 'quarantine' as const };
const line = (overrides: Partial<ExpiryLine>): ExpiryLine => ({
  batchId: uuid(30),
  product: amoxil,
  batchNo: 'AM2301',
  expiryDate: '2027-01-05',
  expiryPrecision: 'day',
  batchStatus: 'ok',
  location: dispensary,
  quantity: 40,
  value: '100.00',
  daysLeft: 20,
  threshold: 30,
  actions: ['return'],
  ...overrides,
});
const report: ExpiryReportResponse = {
  today: '2026-12-16',
  month: null,
  period: null,
  thresholds: [180, 90, 30],
  near: [
    line({}),
    line({ batchId: uuid(31), batchNo: 'AM2302', daysLeft: 60, threshold: 90, actions: ['promote'], quantity: 10 }),
  ],
  expired: [
    line({ batchId: uuid(32), batchNo: 'OLD1', location: quarantine, daysLeft: -3, threshold: null, actions: [] }),
  ],
  totals: {
    thresholds: [
      { days: 180, lots: 0, quantity: 0, value: '0.00' },
      { days: 90, lots: 1, quantity: 10, value: '25.00' },
      { days: 30, lots: 1, quantity: 40, value: '100.00' },
    ],
    expired: { lots: 1, quantity: 40, value: '100.00' },
  },
};

describe('Near expiry', () => {
  it('shows stock by threshold with what to do, and expired stock held in Quarantine', async () => {
    fakeApi(signedIn(['reports.stock', 'costs.view', 'inventory.dispose']), on('GET', '/expiry', ok(report)));
    renderApp('/expiry');
    expect(await screen.findByRole('heading', { name: 'Near expiry' })).toBeInTheDocument();
    const summary = await screen.findByRole('group', { name: 'Summary' });
    expect(within(summary).getByText('Within 30 days').parentElement).toHaveTextContent('1 lot40 units · ETB 100.00');
    expect(within(summary).getByText('Expired, still held')).toBeInTheDocument();

    const [near, expired] = screen.getAllByRole('table');
    const rows = within(near as HTMLElement).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Amoxil (P000001)');
    expect(within(rows[1] as HTMLElement).getByRole('link', { name: 'AM2301' })).toHaveAttribute(
      'href',
      `/batches/${uuid(30)}`,
    );
    expect(rows[1]).toHaveTextContent('in 20 days');
    expect(within(rows[1] as HTMLElement).getByText('Return to supplier')).toHaveAttribute(
      'title',
      'Return it to the supplier while a return is still accepted.',
    );
    expect(within(rows[2] as HTMLElement).getByText('Promote')).toBeInTheDocument();
    expect(within(expired as HTMLElement).getByRole('link', { name: 'OLD1' })).toBeInTheDocument();
    expect(expired).toHaveTextContent('Quarantine');
    expect(screen.getByRole('link', { name: 'Record a disposal' })).toHaveAttribute('href', '/disposals/new');
    expect(screen.queryByRole('link', { name: 'Return to a supplier' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Expiry calendar' })).toHaveAttribute(
      'href',
      '/expiry/calendar',
    );
  });

  it('hides what stock is worth without costs.view, and lists one month from the calendar', async () => {
    const calls = fakeApi(
      signedIn(['reports.stock']),
      on('GET', '/expiry', (call) =>
        ok({
          ...report,
          month: call.path.includes('month=2027-01') ? '2027-01' : null,
          near: report.near.map((l) => ({ ...l, value: null })),
          expired: [],
          totals: {
            thresholds: report.totals.thresholds.map((t) => ({ ...t, value: null })),
            expired: { lots: 0, quantity: 0, value: null },
          },
        }),
      ),
    );
    renderApp('/expiry?month=2027-01');
    expect(await screen.findByRole('heading', { name: 'Expiring in January 2027' })).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/expiry?month=2027-01')).toBe(true);
    expect(screen.queryByRole('columnheader', { name: 'Worth at cost' })).not.toBeInTheDocument();
    expect(screen.queryByText('Expired, still held')).not.toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Back to near expiry' })).toHaveAttribute(
      'href',
      '/expiry',
    );
  });
});

describe('Expiry calendar', () => {
  it('lists the stock expiring in a period chosen in either calendar, without the expired list (#140)', async () => {
    const calls = fakeApi(
      signedIn(['reports.stock']),
      on('GET', '/expiry', (call) =>
        ok(call.path.includes('from=') ? { ...report, period: { from: '2026-12-10', to: '2027-01-08' } } : report),
      ),
    );
    renderApp('/expiry');
    await screen.findByRole('heading', { name: 'Near expiry' });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Show'), 'Expiring in a period');
    expect(await screen.findByRole('heading', { name: 'Expiring in the period' })).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(calls.some((call) => /^\/expiry\?from=\d{4}-\d{2}-\d{2}&to=/.test(call.path))).toBe(true),
    );
    await screen.findByRole('button', { name: 'Export to Excel' });
    expect(screen.queryByRole('heading', { name: 'Expired, still held' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /summary/i })).not.toBeInTheDocument();
  });

  it('lists months with what expires in each, opening a month that has stock', async () => {
    const calendar: ExpiryCalendarResponse = {
      today: '2026-12-16',
      months: [
        { month: '2026-12', lots: 0, quantity: 0, value: '0.00' },
        { month: '2027-01', lots: 2, quantity: 50, value: '125.00' },
      ],
      later: { lots: 3, quantity: 900, value: '2250.00' },
    };
    const calls = fakeApi(signedIn(['reports.stock', 'costs.view']), on('GET', '/expiry/calendar', ok(calendar)));
    renderApp('/expiry/calendar');
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Expiry calendar' })).toBeInTheDocument();
    expect(await screen.findByRole('rowheader', { name: 'December 2026' })).not.toContainElement(
      screen.queryByRole('link', { name: 'December 2026' }),
    );
    expect(screen.getByRole('link', { name: 'January 2027' })).toHaveAttribute('href', '/expiry?month=2027-01');
    expect(screen.getByRole('row', { name: /Later/ })).toHaveTextContent('3900ETB 2,250.00');
    await user.selectOptions(screen.getByLabelText('Show'), '24');
    expect(calls.some((call) => call.path === '/expiry/calendar?months=24')).toBe(true);
  });
});

describe('Alerts on the home page', () => {
  const alerts: Alert[] = [
    {
      id: uuid(60),
      severity: 'warning',
      businessDate: '2026-12-16',
      createdAt: '2026-12-16T00:05:00.000Z',
      data: {
        kind: 'expired_quarantined',
        quarantineId: uuid(61),
        number: 'B01-EXQ-2026-000001',
        lots: 2,
        quantity: 100,
      },
      acknowledgedAt: null,
      acknowledgedBy: null,
    },
    {
      id: uuid(62),
      severity: 'info',
      businessDate: '2026-12-16',
      createdAt: '2026-12-16T00:05:00.000Z',
      data: { kind: 'near_expiry', days: 30, lots: 1, quantity: 40 },
      acknowledgedAt: null,
      acknowledgedBy: null,
    },
  ];

  it('lists open alerts with where to act, and acknowledges them', async () => {
    let open = alerts;
    const calls = fakeApi(
      signedIn(['batches.block', 'reports.stock']),
      on('GET', '/alerts', () => ok({ alerts: open, open: open.length })),
      on('POST', `/alerts/${uuid(60)}/acknowledge`, () => {
        open = open.slice(1);
        return ok({ ...alerts[0], acknowledgedAt: '2026-12-16T08:00:00.000Z', acknowledgedBy: 'Abebe' });
      }),
    );
    renderApp('/');
    const user = userEvent.setup();
    const panel = (await screen.findByRole('heading', { name: '2 alerts' })).closest('section') as HTMLElement;
    const [expired, near] = within(panel).getAllByRole('listitem');
    expect(expired).toHaveTextContent('2 expired lots (100 units) were moved to Quarantine (B01-EXQ-2026-000001).');
    expect(within(expired as HTMLElement).getByRole('link', { name: 'Review expired stock' })).toHaveAttribute(
      'href',
      '/expiry#expired',
    );
    expect(near).toHaveTextContent('1 lot (40 units) now expires within 30 days.');
    await user.click(within(expired as HTMLElement).getByRole('button', { name: 'Acknowledge' }));
    expect(await screen.findByRole('heading', { name: '1 alert' })).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === `/alerts/${uuid(60)}/acknowledge`)).toBe(true);
  });

  it('tells a buyer how many more products are low and where to order them', async () => {
    const low: Alert = {
      id: uuid(63),
      severity: 'warning',
      businessDate: '2026-12-16',
      createdAt: '2026-12-16T00:05:00.000Z',
      data: { kind: 'low_stock', products: 5, newlyLow: 2 },
      acknowledgedAt: null,
      acknowledgedBy: null,
    };
    fakeApi(signedIn(['purchasing.manage']), on('GET', '/alerts', ok({ alerts: [low], open: 1 })));
    const { unmount } = renderApp('/');
    const item = await screen.findByText(/2 more products fell to their reorder level \(5 low in all\)\./);
    expect(within(item.closest('li') as HTMLElement).getByRole('link', { name: 'Order what is low' })).toHaveAttribute(
      'href',
      '/purchase-orders/new',
    );
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toBeInTheDocument();
    unmount();

    fakeApi(signedIn(['reports.all']), on('GET', '/alerts', ok({ alerts: [low], open: 1 })));
    renderApp('/');
    expect(await screen.findByText(/2 more products fell/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Order what is low' })).not.toBeInTheDocument();
  });

  it('shows alerts without a button to those who only read reports, and none to a cashier', async () => {
    fakeApi(signedIn(['reports.all']), on('GET', '/alerts', ok({ alerts, open: 2 })));
    const { unmount } = renderApp('/');
    expect(await screen.findByRole('heading', { name: '2 alerts' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    unmount();

    const calls = fakeApi(signedIn(['pos.sell']), on('GET', '/alerts', ok({ alerts, open: 2 })));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '2 alerts' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.path.startsWith('/alerts'))).toBe(false);
  });
});
