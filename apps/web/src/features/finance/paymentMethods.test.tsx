import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PaymentMethod } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const cash: PaymentMethod = {
  id: '0190a6a2-0000-7000-8000-000000000021',
  code: 'CASH',
  nameEn: 'Cash',
  nameAm: 'ጥሬ ገንዘብ',
  kind: 'cash',
  requiresReference: false,
  sortOrder: 10,
  isActive: true,
};
const telebirr: PaymentMethod = {
  ...cash,
  id: '0190a6a2-0000-7000-8000-000000000022',
  code: 'TELEBIRR',
  nameEn: 'telebirr',
  nameAm: 'ቴሌብር',
  kind: 'mobile_money',
  requiresReference: true,
  sortOrder: 20,
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const listed = on('GET', '/payment-methods', ok({ paymentMethods: [cash, telebirr] }));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('Payment methods', () => {
  it('lists the methods in counter order for a report reader, read-only, and searches by keyword', async () => {
    const calls = fakeApi(signedIn(['reports.all']), listed);
    renderApp('/payment-methods');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('10CASHCashCashNoYes');
    expect(rows[2]).toHaveTextContent('20TELEBIRRtelebirrMobile moneyYesYes');
    expect(screen.queryByRole('button', { name: 'Add a payment method' })).not.toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Search'), 'tele');
    await waitFor(() => expect(query(calls.at(-1) as Call).get('search')).toBe('tele'));
  });

  it('adds a payment method; a code already used shows under the code', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      listed,
      on('POST', '/payment-methods', fail(409, 'ALREADY_EXISTS', { field: 'code' })),
    );
    renderApp('/payment-methods');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add a payment method' }));
    await user.type(screen.getByLabelText('Code'), 'cbe-birr');
    await user.type(screen.getByLabelText('Name (English)'), 'CBE Birr');
    await user.click(screen.getByRole('button', { name: 'Add a payment method' }));
    expect(await screen.findByText('Another payment method has this code.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/payment-methods')).toEqual({
      code: 'CBE-BIRR',
      nameEn: 'CBE Birr',
      nameAm: null,
      kind: 'mobile_money',
      requiresReference: true,
      sortOrder: 100,
    });
  });

  it('never offers a reference or switching off for cash', async () => {
    fakeApi(signedIn(['finance.manage']), listed);
    renderApp('/payment-methods');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit Cash' }));
    expect(screen.queryByLabelText(/transaction reference/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Active: the counter offers it')).not.toBeInTheDocument();
  });

  it('switches a method off', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      listed,
      on('PATCH', `/payment-methods/${telebirr.id}`, ok({ ...telebirr, isActive: false })),
    );
    renderApp('/payment-methods');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit telebirr' }));
    await user.click(screen.getByLabelText('Active: the counter offers it'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(body(calls, 'PATCH', `/payment-methods/${telebirr.id}`)).toEqual({
        nameEn: 'telebirr',
        nameAm: 'ቴሌብር',
        requiresReference: true,
        sortOrder: 20,
        isActive: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
  });
});
