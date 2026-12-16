import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Customer } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const clinic: Customer = {
  id: '0190a6a2-0000-7000-8000-000000000011',
  code: 'C00001',
  name: 'Bole Clinic',
  tin: '0012345678',
  contactName: 'Hana Tesfaye',
  phone: '+251 911 234567',
  address: null,
  creditLimit: '25000.00',
  paymentTermsDays: 30,
  notes: null,
  isActive: true,
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const listed = on('GET', '/customers', ok({ customers: [clinic], total: 1 }));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('Customers', () => {
  it('lets the counter find a customer by keyword, without adding or editing', async () => {
    const calls = fakeApi(signedIn(['pos.sell']), listed);
    const { router } = renderApp('/customers');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('C00001Bole Clinic0012345678+251 911 234567ETB 25,000.00Yes');
    expect(screen.queryByRole('link', { name: 'Add a customer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Bole Clinic' })).not.toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Search'), 'bole');
    await waitFor(() => expect(router.state.location.search).toBe('?q=bole'));
    await waitFor(() => expect(query(calls.at(-1) as Call).get('search')).toBe('bole'));
  });

  it('is not open to a user who neither sells, keeps finance nor reads reports', async () => {
    fakeApi(signedIn(['purchasing.manage']));
    renderApp('/customers');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });

  it('adds a customer with a credit limit, checking the limit as the API does', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      listed,
      on('POST', '/customers', { status: 201, body: clinic }),
    );
    const { router } = renderApp('/customers/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Bole Clinic');
    await user.clear(screen.getByLabelText('Credit limit'));
    await user.type(screen.getByLabelText('Credit limit'), '-5');
    await user.click(screen.getByRole('button', { name: 'Add a customer' }));
    expect(screen.getByLabelText('Credit limit')).toHaveAttribute('aria-invalid', 'true');
    expect(body(calls, 'POST', '/customers')).toBeUndefined();

    await user.clear(screen.getByLabelText('Credit limit'));
    await user.type(screen.getByLabelText('Credit limit'), '25000');
    const terms = screen.getByLabelText('Payment terms (days)');
    expect(terms).toHaveValue('30');
    await user.clear(terms);
    await user.type(terms, '400');
    await user.click(screen.getByRole('button', { name: 'Add a customer' }));
    await waitFor(() => expect(terms).toHaveAttribute('aria-invalid', 'true'));
    await user.clear(terms);
    await user.type(terms, '45');
    await user.click(screen.getByRole('button', { name: 'Add a customer' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers'));
    expect(body(calls, 'POST', '/customers')).toEqual({
      name: 'Bole Clinic',
      creditLimit: '25000',
      paymentTermsDays: 45,
      tin: null,
      contactName: null,
      phone: null,
      address: null,
      notes: null,
    });
  });

  it('shows a taken name under the name', async () => {
    fakeApi(signedIn(['finance.manage']), on('POST', '/customers', fail(409, 'ALREADY_EXISTS', { field: 'name' })));
    renderApp('/customers/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Bole Clinic');
    await user.click(screen.getByRole('button', { name: 'Add a customer' }));
    expect(await screen.findByText('Another customer has this name.')).toBeInTheDocument();
  });

  it('edits and deactivates a customer, keeping its code', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      listed,
      on('GET', `/customers/${clinic.id}`, ok(clinic)),
      on('PATCH', `/customers/${clinic.id}`, ok({ ...clinic, isActive: false })),
    );
    renderApp('/customers');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Bole Clinic' }));
    expect(await screen.findByRole('heading', { name: 'Edit Bole Clinic' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Active: may buy on credit'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body(calls, 'PATCH', `/customers/${clinic.id}`)).toMatchObject({ isActive: false }));
  });
  it("shows a customer's statement from the list: opening, each entry with the running balance, and closing", async () => {
    const entry = (type: 'sale' | 'void' | 'return', number: string, amount: string, balance: string) => ({
      type,
      documentId: `${clinic.id.slice(0, -2)}${number.slice(-2)}`,
      number,
      saleNumber: 'B01-SAL-2026-000001',
      businessDate: '2026-12-10',
      createdAt: '2026-12-10T08:00:00Z',
      amount,
      balance,
    });
    const calls = fakeApi(
      signedIn(['reports.all']),
      listed,
      on(
        'GET',
        `/customers/${clinic.id}/statement`,
        ok({
          customer: { id: clinic.id, code: clinic.code, name: clinic.name, creditLimit: clinic.creditLimit },
          from: '2026-12-01',
          to: '2026-12-14',
          opening: '40.00',
          closing: '85.00',
          entries: [
            entry('sale', 'B01-SAL-2026-000001', '90.00', '130.00'),
            entry('return', 'B01-SRT-2026-000001', '-45.00', '85.00'),
          ],
        }),
      ),
    );
    const { router } = renderApp('/customers');
    const user = userEvent.setup();
    expect(screen.queryByRole('link', { name: 'Bole Clinic' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('link', { name: 'Statement of Bole Clinic' }));
    expect(await screen.findByRole('heading', { name: 'Statement of Bole Clinic (C00001)' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/customers/${clinic.id}/statement`);
    expect(screen.getByText('Credit limit: ETB 25,000.00')).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Owed at the startETB 40.00');
    expect(rows[2]).toHaveTextContent('Credit saleB01-SAL-2026-000001ETB 90.00ETB 130.00');
    expect(rows[3]).toHaveTextContent('ReturnB01-SRT-2026-000001B01-SAL-2026-000001ETB -45.00ETB 85.00');
    expect(rows[4]).toHaveTextContent('Owed at the endETB 85.00');
    expect(query(calls.at(-1) as Call).toString()).toBe('');
  });

  it('takes the period from the address, so a statement can be bookmarked', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on('GET', `/customers/${clinic.id}/statement`, fail(400, 'VALIDATION_FAILED')),
    );
    renderApp(`/customers/${clinic.id}/statement?from=2026-12-01&to=2026-12-14`);
    await screen.findByRole('heading', { name: 'Statement' });
    await waitFor(() => expect(query(calls.at(-1) as Call).get('from')).toBe('2026-12-01'));
    expect(query(calls.at(-1) as Call).get('to')).toBe('2026-12-14');
  });
});
