import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CashDrawer, Shift } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const me = '00000000-0000-4000-8000-000000000001';
const till: CashDrawer = { id: '0190a6a2-0000-7000-8000-000000000031', name: 'Till 1', isActive: true };
const open: Shift = {
  id: '0190a6a2-0000-7000-8000-000000000041',
  number: 'B01-SHF-2026-000001',
  drawer: { id: till.id, name: till.name },
  user: { id: me, name: 'Abebe Kebede' },
  businessDate: '2026-12-11',
  status: 'open',
  openingFloat: '500.00',
  openedAt: '2026-12-11T06:00:00.000Z',
  closedAt: null,
  closedBy: null,
  countedCash: null,
  variance: null,
  payIns: '0.00',
  payOuts: '0.00',
  cashSales: null,
  cashRefunds: null,
  cashExpenses: null,
  cashReceived: null,
  expectedCash: null,
  denominations: null,
  varianceNote: null,
  movements: [],
};
const closed: Shift = {
  ...open,
  status: 'closed',
  closedAt: '2026-12-11T14:00:00.000Z',
  closedBy: { id: me, name: 'Abebe Kebede' },
  countedCash: '495.00',
  expectedCash: '500.00',
  cashSales: '0.00',
  cashRefunds: '0.00',
  variance: '-5.00',
  denominations: { '200': 2, '50': 1, '10': 4, '5': 1 },
  varianceNote: 'A note missing',
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const body = (calls: Call[], method: string, path: string) =>
  calls.filter((call) => call.method === method && call.path === path).map((call) => call.body);

describe('My shift', () => {
  it('opens a shift on the only drawer with a float', async () => {
    const calls = fakeApi(
      signedIn(['pos.sell', 'shift.own']),
      on('GET', '/shifts/current', ok({ shift: null })),
      on('GET', '/cash-drawers', ok({ drawers: [till, { ...till, id: 'x', name: 'Old', isActive: false }] })),
      on('POST', '/shifts', { status: 201, body: open }),
    );
    renderApp('/shift');
    const user = userEvent.setup();
    expect(await screen.findByText('You have no open shift. Nobody sells without one.')).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Cash drawer'))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', 'Till 1']);
    await user.clear(screen.getByLabelText('Opening float'));
    await user.type(screen.getByLabelText('Opening float'), '500');
    await user.click(screen.getByRole('button', { name: 'Open the shift' }));
    await waitFor(() => expect(body(calls, 'POST', '/shifts')).toEqual([{ drawerId: till.id, openingFloat: '500' }]));
  });

  it('shows the open shift without the expected cash, pays out, and closes with a blind count', async () => {
    const calls = fakeApi(
      signedIn(['pos.sell', 'shift.own']),
      on('GET', '/shifts/current', ok({ shift: open })),
      on('POST', `/shifts/${open.id}/cash-movements`, { status: 201, body: open }),
      on('POST', `/shifts/${open.id}/close`, (call: Call) =>
        (call.body as { varianceNote?: string }).varianceNote ? ok(closed) : fail(422, 'VARIANCE_NOTE_REQUIRED'),
      ),
      on('GET', `/shifts/${open.id}`, ok(closed)),
    );
    const { router } = renderApp('/shift');
    const user = userEvent.setup();
    expect(await screen.findByText('B01-SHF-2026-000001')).toBeInTheDocument();
    expect(screen.queryByText('Expected cash')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('In or out'), 'pay_out');
    await user.type(screen.getByLabelText('Amount'), '20');
    await user.type(screen.getByLabelText('Reason'), 'Taxi for a delivery');
    await user.click(screen.getByRole('button', { name: 'Record' }));
    await waitFor(() =>
      expect(body(calls, 'POST', `/shifts/${open.id}/cash-movements`)).toEqual([
        { kind: 'pay_out', amount: '20', reason: 'Taxi for a delivery' },
      ]),
    );

    await user.click(screen.getByRole('button', { name: 'Close the shift' }));
    await user.type(screen.getByLabelText('How many of ETB 200.00'), '2');
    await user.type(screen.getByLabelText('How many of ETB 50.00'), '1');
    await user.type(screen.getByLabelText('How many of ETB 10.00'), '4');
    await user.type(screen.getByLabelText('How many of ETB 5.00'), '1');
    const count = screen.getByRole('form', { name: 'Close shift B01-SHF-2026-000001' });
    expect(within(count).getByRole('status')).toHaveTextContent('ETB 495.00');
    await user.click(screen.getByRole('button', { name: 'Close with this count' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The count differs from the expected cash');
    await user.type(screen.getByLabelText('Note on the variance'), 'A note missing');
    await user.click(screen.getByRole('button', { name: 'Close with this count' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/shifts/${open.id}`));
    expect(body(calls, 'POST', `/shifts/${open.id}/close`).at(-1)).toEqual({
      denominations: { '200': 2, '50': 1, '10': 4, '5': 1 },
      varianceNote: 'A note missing',
    });
    expect(await screen.findByText('ETB -5.00')).toBeInTheDocument();
    expect(screen.getByText('Expected cash')).toBeInTheDocument();
  });

  it('is not open to a user without shift.own', async () => {
    fakeApi(signedIn(['reports.all']));
    renderApp('/shift');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});

describe('Shift reports', () => {
  it('finds shifts by keyword and lets a manager close another user’s shift', async () => {
    const theirs = { ...open, user: { id: 'someone', name: 'Almaz Tesfaye' }, expectedCash: '500.00' };
    const calls = fakeApi(
      signedIn(['day.close']),
      on('GET', '/shifts', ok({ shifts: [theirs], total: 1 })),
      on('GET', `/shifts/${open.id}`, ok(theirs)),
    );
    const { router } = renderApp('/shifts');
    const user = userEvent.setup();
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('B01-SHF-2026-000001');
    expect(rows[1]).toHaveTextContent('Almaz Tesfaye');
    await user.type(screen.getByLabelText('Search'), 'almaz');
    await waitFor(() => expect(router.state.location.search).toBe('?q=almaz'));
    await waitFor(() => expect(new URLSearchParams(calls.at(-1)!.path.split('?')[1]).get('search')).toBe('almaz'));
    await user.click(screen.getByRole('link', { name: 'B01-SHF-2026-000001' }));
    expect(await screen.findByRole('heading', { name: 'Shift B01-SHF-2026-000001' })).toBeInTheDocument();
    expect(screen.getByText('Expected cash')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close the shift' })).toBeInTheDocument();
  });
});

describe('Cash drawers', () => {
  it('adds a drawer, and shows why one in use cannot be switched off', async () => {
    const calls = fakeApi(
      signedIn(['day.close']),
      on('GET', '/cash-drawers', ok({ drawers: [till] })),
      on('POST', '/cash-drawers', { status: 201, body: { ...till, id: 'new', name: 'Till 2' } }),
      on(
        'PATCH',
        `/cash-drawers/${till.id}`,
        fail(400, 'VALIDATION_FAILED', {
          issues: [{ path: ['body', 'isActive'], message: 'A shift is open on this drawer: close it first' }],
        }),
      ),
    );
    renderApp('/cash-drawers');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Till 2');
    await user.click(screen.getByRole('button', { name: 'Add a drawer' }));
    await waitFor(() => expect(body(calls, 'POST', '/cash-drawers')).toEqual([{ name: 'Till 2' }]));
    await user.click(screen.getByRole('button', { name: 'Switch off Till 1' }));
    expect(await screen.findByText('A shift is open on this drawer: close it first')).toBeInTheDocument();
  });
});
