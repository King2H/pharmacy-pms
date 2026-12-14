import { birthDateForAge, type Patient } from '@pms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../../i18n/index.js';
import { today } from '../../lib/dates.js';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';
import { PatientPicker } from './PatientPicker.js';

const abebe: Patient = {
  id: '0190a6a2-0000-7000-8000-000000000021',
  code: 'P000001',
  fullName: 'Abebe Kebede',
  sex: 'male',
  birthDate: birthDateForAge(today(), 40),
  birthDateEstimated: true,
  phone: '+251 911 234567',
  idType: null,
  idNumber: null,
  address: null,
  allergies: 'Penicillin',
  notes: null,
  isActive: true,
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const listed = on('GET', '/patients', ok({ patients: [abebe], total: 1 }));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('Patients', () => {
  it('lets an auditor find patients by keyword, with their age, without registering or editing', async () => {
    const calls = fakeApi(signedIn(['patients.view']), listed);
    const { router } = renderApp('/patients');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('P000001Abebe KebedeMale40 ≈+251 911 234567PenicillinYes');
    expect(screen.queryByRole('link', { name: 'Register a patient' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Abebe Kebede' })).not.toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Search'), 'abebe');
    await waitFor(() => expect(router.state.location.search).toBe('?q=abebe'));
    await waitFor(() => expect(query(calls.at(-1) as Call).get('search')).toBe('abebe'));
  });

  it('is kept from a cashier, who may not see patient records', async () => {
    fakeApi(signedIn(['pos.sell', 'shift.own']));
    renderApp('/patients');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });

  it('registers a patient with only a name, sex and age (G20)', async () => {
    const calls = fakeApi(signedIn(['patients.manage']), listed, on('POST', '/patients', { status: 201, body: abebe }));
    const { router } = renderApp('/patients/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Register a patient' }));
    expect(screen.getByLabelText('Full name')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Choose the sex.')).toBeInTheDocument();
    expect(screen.getByLabelText('Age')).toHaveAttribute('aria-invalid', 'true');
    expect(body(calls, 'POST', '/patients')).toBeUndefined();

    await user.type(screen.getByLabelText('Full name'), '  Abebe Kebede ');
    await user.click(screen.getByLabelText('Male'));
    await user.type(screen.getByLabelText('Age'), '40');
    await user.type(screen.getByLabelText('Allergies'), 'Penicillin');
    await user.click(screen.getByRole('button', { name: 'Register a patient' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/patients'));
    expect(body(calls, 'POST', '/patients')).toEqual({
      fullName: 'Abebe Kebede',
      sex: 'male',
      ageYears: 40,
      phone: null,
      idType: null,
      idNumber: null,
      address: null,
      allergies: 'Penicillin',
      notes: null,
    });
  });

  it('takes a known date of birth, and the ID type and number together', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      listed,
      on('POST', '/patients', fail(409, 'ALREADY_EXISTS', { field: 'idNumber', code: 'P000007' })),
    );
    renderApp('/patients/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Full name'), 'Almaz Tesfaye');
    await user.click(screen.getByLabelText('Female'));
    await user.click(screen.getByLabelText('The date of birth is known'));
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await user.type(screen.getByLabelText('ID number'), 'ep123');
    await user.click(screen.getByRole('button', { name: 'Register a patient' }));
    expect(screen.getByText('Choose the kind of ID document.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/patients')).toBeUndefined();

    await user.selectOptions(screen.getByLabelText('ID document'), 'Passport');
    await user.click(screen.getByRole('button', { name: 'Register a patient' }));
    expect(await screen.findByText('Patient P000007 already has this ID document.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/patients')).toMatchObject({
      sex: 'female',
      birthDate: today(),
      idType: 'passport',
      idNumber: 'ep123',
    });
  });

  it('corrects a patient without moving the estimated birth date when the age is unchanged', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      listed,
      on('GET', `/patients/${abebe.id}`, ok(abebe)),
      on('PATCH', `/patients/${abebe.id}`, ok(abebe)),
    );
    const { router } = renderApp(`/patients/${abebe.id}/edit`);
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Age')).toHaveValue('40');
    await user.clear(screen.getByLabelText('Allergies'));
    await user.type(screen.getByLabelText('Allergies'), 'Sulfa drugs');
    await user.click(screen.getByLabelText('Active: may be found for dispensing'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/patients'));
    const sent = body(calls, 'PATCH', `/patients/${abebe.id}`) as Record<string, unknown>;
    expect(sent).toMatchObject({ allergies: 'Sulfa drugs', isActive: false, fullName: 'Abebe Kebede' });
    expect(sent).not.toHaveProperty('ageYears');
    expect(sent).not.toHaveProperty('birthDate');
  });
});

describe('PatientPicker', () => {
  function Harness() {
    const [patient, setPatient] = useState<Patient | null>(null);
    return (
      <>
        <PatientPicker label="Patient" value={patient} onChange={setPatient} />
        <output aria-label="chosen">{patient?.code ?? 'none'}</output>
      </>
    );
  }

  it('finds active patients on the server, telling them apart by number, sex and age', async () => {
    const calls = fakeApi(on('GET', '/patients', ok({ patients: [abebe], total: 1 })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={createI18n('en')}>
          <Harness />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    await pick(userEvent.setup(), 'Patient', 'abe', 'Abebe Kebede (P000001) Male, 40 years');
    expect(screen.getByLabelText('chosen')).toHaveTextContent('P000001');
    const sent = query(calls.find((call) => call.path.startsWith('/patients')) as Call);
    expect(Object.fromEntries(sent)).toEqual({ search: 'abe', status: 'active', pageSize: '9' });
  });
});
