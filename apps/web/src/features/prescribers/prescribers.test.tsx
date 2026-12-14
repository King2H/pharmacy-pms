import type { Facility, Prescriber } from '@pms/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const bethel: Facility = {
  id: '0190a6a2-0000-7000-8000-000000000031',
  name: 'Bethel Medium Clinic',
  kind: 'clinic',
  town: 'Addis Ababa',
  phone: null,
  isActive: true,
};

const hana: Prescriber = {
  id: '0190a6a2-0000-7000-8000-000000000032',
  fullName: 'Dr. Hana Tesfaye',
  profession: 'physician',
  licenceNumber: 'MD-01234',
  facility: { id: bethel.id, name: bethel.name, town: bethel.town },
  phone: null,
  isActive: true,
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const facilities = on('GET', '/facilities', ok({ facilities: [bethel], total: 1 }));
const prescribers = on('GET', '/prescribers', ok({ prescribers: [hana], total: 1 }));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('Prescribers', () => {
  it('lets an auditor find prescribers by keyword, without adding or editing', async () => {
    const calls = fakeApi(signedIn(['patients.view']), prescribers);
    const { router } = renderApp('/prescribers');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Dr. Hana TesfayePhysicianMD-01234Bethel Medium ClinicYes');
    expect(screen.queryByRole('link', { name: 'Add a prescriber' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Dr. Hana Tesfaye' })).not.toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Search'), 'bethel');
    await waitFor(() => expect(router.state.location.search).toBe('?q=bethel'));
    await waitFor(() => expect(query(calls.at(-1) as Call).get('search')).toBe('bethel'));
  });

  it('is kept from a cashier', async () => {
    fakeApi(signedIn(['pos.sell']));
    renderApp('/prescribers');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });

  it('adds a prescriber at a facility found by search', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      prescribers,
      facilities,
      on('POST', '/prescribers', { status: 201, body: hana }),
    );
    const { router } = renderApp('/prescribers/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add a prescriber' }));
    expect(screen.getByLabelText('Full name')).toHaveAttribute('aria-invalid', 'true');
    expect(body(calls, 'POST', '/prescribers')).toBeUndefined();

    await user.type(screen.getByLabelText('Full name'), 'Dr. Hana Tesfaye');
    await user.type(screen.getByLabelText('Licence number'), 'md-01234');
    await pick(user, 'Facility', 'beth', 'Bethel Medium Clinic, Addis Ababa');
    await user.click(screen.getByRole('button', { name: 'Add a prescriber' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/prescribers'));
    expect(body(calls, 'POST', '/prescribers')).toEqual({
      fullName: 'Dr. Hana Tesfaye',
      profession: 'physician',
      licenceNumber: 'md-01234',
      facilityId: bethel.id,
      phone: null,
    });
    const searched = calls.find((call) => call.path.startsWith('/facilities?')) as Call;
    expect(query(searched).get('status')).toBe('active');
  });

  it('names who already has a licence number, and lets the facility be cleared', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      prescribers,
      on('GET', `/prescribers/${hana.id}`, ok(hana)),
      on('PATCH', `/prescribers/${hana.id}`, () => ({
        ...fail(409, 'ALREADY_EXISTS', { field: 'licenceNumber', name: 'Dr. Abebe Hailu' }),
      })),
    );
    renderApp(`/prescribers/${hana.id}/edit`);
    const user = userEvent.setup();
    expect(await screen.findByRole('combobox', { name: 'Facility' })).toHaveValue('Bethel Medium Clinic, Addis Ababa');
    await user.click(screen.getByRole('button', { name: 'Clear Facility' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Dr. Abebe Hailu already has this licence number.')).toBeInTheDocument();
    expect(body(calls, 'PATCH', `/prescribers/${hana.id}`)).toMatchObject({ facilityId: null, isActive: true });
  });
});

describe('Health facilities', () => {
  it('lists facilities by kind and town, and adds one', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      facilities,
      on('POST', '/facilities', { status: 201, body: bethel }),
    );
    const { router } = renderApp('/facilities');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Bethel Medium ClinicClinicAddis Ababa—Yes');
    await userEvent.click(screen.getByRole('link', { name: 'Add a facility' }));

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Yekatit 12 Hospital');
    await user.selectOptions(screen.getByLabelText('Kind'), 'Hospital');
    await user.type(screen.getByLabelText('Town'), 'Addis Ababa');
    await user.type(screen.getByLabelText('Phone'), '12');
    await user.click(screen.getByRole('button', { name: 'Add a facility' }));
    expect(screen.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
    await user.clear(screen.getByLabelText('Phone'));
    await user.click(screen.getByRole('button', { name: 'Add a facility' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/facilities'));
    expect(body(calls, 'POST', '/facilities')).toEqual({
      name: 'Yekatit 12 Hospital',
      kind: 'hospital',
      town: 'Addis Ababa',
      phone: null,
    });
  });

  it('says when a facility of that name is already listed in the town', async () => {
    fakeApi(
      signedIn(['patients.manage']),
      facilities,
      on('GET', `/facilities/${bethel.id}`, ok(bethel)),
      on('PATCH', `/facilities/${bethel.id}`, fail(409, 'ALREADY_EXISTS', { field: 'name' })),
    );
    renderApp(`/facilities/${bethel.id}/edit`);
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Active: may be chosen for prescribers'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A facility of this name is already listed in this town.')).toBeInTheDocument();
  });
});
