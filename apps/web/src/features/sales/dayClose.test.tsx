import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DayReport } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const method = (n: number, code: string, nameEn: string, kind: DayReport['methods'][number]['method']['kind']) => ({
  id: uuid(n),
  code,
  nameEn,
  nameAm: null,
  kind,
});
const cash = method(1, 'CASH', 'Cash', 'cash');
const telebirr = method(2, 'TELEBIRR', 'telebirr', 'mobile_money');
const shift = {
  id: uuid(41),
  number: 'B01-SHF-2026-000001',
  cashier: { id: uuid(11), name: 'Almaz Bekele' },
  drawer: 'Till 1',
  status: 'closed' as const,
  openingFloat: '100.00',
  expectedCash: '145.00',
  countedCash: '140.00',
  variance: '-5.00',
};
const report = (overrides: Partial<DayReport> = {}): DayReport => ({
  businessDate: '2026-12-14',
  status: 'open',
  closedThrough: '2026-12-13',
  close: null,
  sales: { count: 3, total: '60.00' },
  voids: { count: 1, total: '5.00' },
  returns: { count: 1, total: '5.00' },
  lateEntries: { count: 0, total: '0.00' },
  methods: [
    { method: cash, taken: '50.00', refunded: '5.00', received: '0.00', net: '45.00' },
    { method: telebirr, taken: '10.00', refunded: '5.00', received: '20.00', net: '25.00' },
  ],
  references: [
    {
      method: telebirr,
      kind: 'sale',
      number: 'B01-SAL-2026-000002',
      reference: 'TX-9',
      payer: 'Abebe 0911223344',
      amount: '10.00',
      createdAt: '2026-12-14T08:00:00Z',
    },
    {
      method: telebirr,
      kind: 'payment',
      number: 'B01-CPY-2026-000001',
      reference: 'TX-12',
      payer: null,
      amount: '20.00',
      createdAt: '2026-12-14T09:00:00Z',
    },
  ],
  customerPayments: {
    received: { count: 1, total: '20.00' },
    voided: { count: 0, total: '0.00' },
    payments: [
      {
        id: uuid(30),
        number: 'B01-CPY-2026-000001',
        customer: { id: uuid(31), code: 'C00001', name: 'Bethel Clinic' },
        method: telebirr,
        reference: 'TX-12',
        payer: null,
        amount: '20.00',
        status: 'posted',
      },
    ],
  },
  shifts: [shift],
  cash: { expected: '145.00', counted: '140.00', variance: '-5.00' },
  ...overrides,
});
const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');

describe('day close', () => {
  it('shows the day by method, reference and shift, and closes it after the manager confirms', async () => {
    let closed = false;
    const calls = fakeApi(
      signedIn(['day.close']),
      on('GET', '/day-close', () =>
        ok(
          closed
            ? report({
                status: 'closed',
                closedThrough: '2026-12-14',
                close: { closedAt: '2026-12-14T18:00:00Z', closedBy: { id: uuid(12), name: 'Hana' }, note: 'Counted' },
              })
            : report(),
        ),
      ),
      on('POST', '/day-close', () => {
        closed = true;
        return { status: 201, body: report({ status: 'closed' }) };
      }),
    );
    renderApp('/day-close');
    const user = userEvent.setup();
    expect(await screen.findByText(/Open: the day can still take sales/)).toBeInTheDocument();
    expect(screen.getByText('3: ETB 60.00')).toBeInTheDocument();
    // Late-entered paper sales (#164) are listed only on a day that has some.
    expect(screen.queryByText('Of which paper sales entered late')).not.toBeInTheDocument();
    const methods = within(screen.getAllByRole('table')[0]!).getAllByRole('row');
    expect(methods[1]).toHaveTextContent('CashETB 50.00ETB 5.00ETB 0.00ETB 45.00');
    expect(methods[2]).toHaveTextContent('telebirrETB 10.00ETB 5.00ETB 20.00ETB 25.00');
    expect(within(screen.getAllByRole('table')[1]!).getAllByRole('row')[1]).toHaveTextContent(
      'telebirrSale B01-SAL-2026-000002TX-9Abebe 0911223344ETB 10.00',
    );
    expect(within(screen.getAllByRole('table')[1]!).getAllByRole('row')[2]).toHaveTextContent(
      'telebirrCustomer payment B01-CPY-2026-000001TX-12—ETB 20.00',
    );
    expect(within(screen.getByRole('table', { name: 'Customer payments' })).getAllByRole('row')[1]).toHaveTextContent(
      'B01-CPY-2026-000001Bethel Clinic C00001telebirrTX-12—ETB 20.00',
    );
    const shifts = within(screen.getAllByRole('table')[3]!).getAllByRole('row');
    expect(shifts[1]).toHaveTextContent('B01-SHF-2026-000001Almaz BekeleTill 1ETB 145.00ETB 140.00ETB -5.00');

    await user.type(screen.getByLabelText('Note (optional)'), 'Counted');
    await user.click(screen.getByRole('button', { name: 'Close the business day' }));
    expect(screen.getByText(/Closing locks the day/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Yes, close and lock the day' }));
    expect(await screen.findByText(/Closed by Hana: nothing more is dated on this day/)).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ businessDate: '2026-12-14', note: 'Counted' });
    expect(screen.queryByRole('button', { name: 'Close the business day' })).not.toBeInTheDocument();
  });

  it('asks for open shifts to be closed first, and says why the server refused', async () => {
    fakeApi(
      signedIn(['day.close']),
      on(
        'GET',
        '/day-close',
        ok(report({ shifts: [{ ...shift, status: 'open', expectedCash: null, countedCash: null, variance: null }] })),
      ),
    );
    renderApp('/day-close');
    expect(await screen.findByRole('alert')).toHaveTextContent('Close these shifts first: B01-SHF-2026-000001.');
    expect(screen.queryByRole('button', { name: 'Close the business day' })).not.toBeInTheDocument();
  });

  it('shows the server refusal when a shift of an earlier day is still open', async () => {
    fakeApi(
      signedIn(['day.close']),
      on('GET', '/day-close', ok(report())),
      on(
        'POST',
        '/day-close',
        fail(409, 'DAY_NOT_CLOSABLE', { reason: 'open_shifts', shifts: ['B01-SHF-2026-000007'] }),
      ),
    );
    renderApp('/day-close');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Close the business day' }));
    await user.click(screen.getByRole('button', { name: 'Yes, close and lock the day' }));
    expect(await screen.findByText('Close these shifts first: B01-SHF-2026-000007.')).toBeInTheDocument();
  });

  it('lets finance read a day from the address, without closing it', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on('GET', '/day-close', ok(report({ businessDate: '2026-12-10', lateEntries: { count: 2, total: '25.00' } }))),
    );
    renderApp('/day-close?date=2026-12-10');
    expect(await screen.findByText('3: ETB 60.00')).toBeInTheDocument();
    // Counted in the sales above, and shown apart as paper sales entered late (#164).
    expect(screen.getByText('Of which paper sales entered late').nextElementSibling).toHaveTextContent('2: ETB 25.00');
    await waitFor(() =>
      expect(query(calls.find((call) => call.path.startsWith('/day-close'))!).get('date')).toBe('2026-12-10'),
    );
    expect(screen.queryByRole('heading', { name: 'Close the day' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print the day report' })).toBeInTheDocument();
  });
});
