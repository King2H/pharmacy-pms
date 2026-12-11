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
    await user.click(screen.getByRole('button', { name: 'Add a customer' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/customers'));
    expect(body(calls, 'POST', '/customers')).toEqual({
      name: 'Bole Clinic',
      creditLimit: '25000',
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
});
