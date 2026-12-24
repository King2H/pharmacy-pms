import { birthDateForAge, type Patient, type Prescriber, type Prescription } from '@pms/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { today } from '../../lib/dates.js';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';
import { notRecorded, recordedAllergies } from '../../tests/allergies.js';

const almaz: Patient = {
  id: '0190a6a2-0000-7000-8000-000000000041',
  code: 'P000007',
  fullName: 'Almaz Kebede',
  sex: 'female',
  birthDate: birthDateForAge(today(), 34),
  birthDateEstimated: true,
  phone: null,
  idType: null,
  idNumber: null,
  address: null,
  allergyRecord: notRecorded,
  earlierAllergyNotes: null,
  notes: null,
  isActive: true,
};

const dawit: Prescriber = {
  id: '0190a6a2-0000-7000-8000-000000000042',
  fullName: 'Dr. Dawit Haile',
  profession: 'physician',
  licenceNumber: 'MD-1234',
  facility: { id: '0190a6a2-0000-7000-8000-000000000043', name: 'Tikur Anbessa', town: 'Addis Ababa' },
  phone: null,
  isActive: true,
};

const amoxicillin = { id: '0190a6a2-0000-7000-8000-000000000044', innName: 'Amoxicillin', atcCode: null };

const rx: Prescription = {
  id: '0190a6a2-0000-7000-8000-000000000045',
  number: 'B01-RX-2026-000003',
  branch: { id: '00000000-0000-4000-8000-0000000000b1', code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
  patient: {
    id: almaz.id,
    code: almaz.code,
    fullName: almaz.fullName,
    sex: 'female',
    birthDate: almaz.birthDate,
    allergyRecord: recordedAllergies,
    earlierAllergyNotes: 'Penicillin',
  },
  prescriber: { id: dawit.id, fullName: dawit.fullName, licenceNumber: 'MD-1234' },
  facility: dawit.facility,
  issueDate: '2026-12-14',
  kind: 'normal',
  serialNumber: null,
  validUntil: '2027-01-13',
  notes: null,
  state: 'open',
  cancellation: null,
  items: [
    {
      id: '0190a6a2-0000-7000-8000-000000000046',
      lineNo: 1,
      generic: { id: amoxicillin.id, innName: 'Amoxicillin' },
      product: null,
      dose: '500 mg',
      frequency: 'Three times a day',
      duration: '7 days',
      route: null,
      quantity: 21,
      refills: 0,
      dispensedQuantity: 0,
      balance: 21,
      instructions: null,
    },
  ],
  attachments: [],
  createdAt: '2026-12-14T08:00:00.000Z',
  createdBy: 'Abebe Kebede',
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('The prescription register', () => {
  it('lets an auditor find prescriptions by keyword and state, without entering any', async () => {
    const calls = fakeApi(
      signedIn(['patients.view']),
      on('GET', '/prescriptions', ok({ prescriptions: [{ ...rx, itemCount: 1 }], total: 1 })),
    );
    const { router } = renderApp('/prescriptions');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('B01-RX-2026-000003');
    expect(rows[1]).toHaveTextContent('Almaz Kebede P000007');
    expect(rows[1]).toHaveTextContent('Open');
    expect(screen.queryByRole('link', { name: 'Enter a prescription' })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Search'), 'almaz');
    await waitFor(() => expect(router.state.location.search).toBe('?q=almaz'));
    await user.selectOptions(screen.getByLabelText('State'), 'Can be dispensed');
    await waitFor(() => expect(query(calls.at(-1) as Call).get('state')).toBe('active'));
    expect(query(calls.at(-1) as Call).get('search')).toBe('almaz');
  });

  it('is kept from a cashier', async () => {
    fakeApi(signedIn(['pos.sell']));
    renderApp('/prescriptions');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});

describe('Entering a prescription', () => {
  it('takes the facility from the prescriber, needs a medicine, and opens the entry to attach its photo', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      on('GET', '/patients', ok({ patients: [almaz], total: 1 })),
      on('GET', '/prescribers', ok({ prescribers: [dawit], total: 1 })),
      on('GET', '/generics', ok([amoxicillin])),
      on('POST', '/prescriptions', { status: 201, body: rx }),
      on('GET', `/prescriptions/${rx.id}`, ok(rx)),
    );
    const { router } = renderApp('/prescriptions/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Enter the prescription' }));
    expect(screen.getByText('Choose the patient.')).toBeInTheDocument();
    expect(screen.getByText('Choose the medicine.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/prescriptions')).toBeUndefined();

    await pick(user, 'Patient', 'alm', /Almaz Kebede \(P000007\)/);
    await pick(user, 'Prescriber', 'daw', /Dr. Dawit Haile/);
    expect(screen.getByRole('combobox', { name: 'Facility' })).toHaveValue('Tikur Anbessa, Addis Ababa');
    await pick(user, 'Generic', 'amox', 'Amoxicillin');
    await user.type(screen.getByLabelText('Quantity'), '21');
    await user.type(screen.getByLabelText('Dose'), '500 mg');
    await user.click(screen.getByRole('button', { name: 'Enter the prescription' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/prescriptions/${rx.id}`));
    expect(body(calls, 'POST', '/prescriptions')).toEqual({
      patientId: almaz.id,
      prescriberId: dawit.id,
      facilityId: dawit.facility?.id,
      issueDate: today(),
      kind: 'normal',
      serialNumber: null,
      notes: null,
      items: [
        {
          genericId: amoxicillin.id,
          productId: null,
          quantity: 21,
          refills: 0,
          dose: '500 mg',
          frequency: null,
          duration: null,
          routeId: null,
          instructions: null,
        },
      ],
    });
    expect(await screen.findByText(/Attach a photo of the paper prescription below/)).toBeInTheDocument();
  });

  it('asks a controlled prescription for its serial number and offers no refills', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      on(
        'POST',
        '/prescriptions',
        fail(409, 'ALREADY_EXISTS', { field: 'serialNumber', number: 'B01-RX-2026-000001' }),
      ),
    );
    renderApp('/prescriptions/new');
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Refills')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Controlled medicine'));
    expect(screen.queryByLabelText('Refills')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enter the prescription' }));
    expect(screen.getByText('A controlled prescription needs the serial number of its form.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/prescriptions')).toBeUndefined();
  });
});

describe('A prescription', () => {
  it('shows what is left, the patient’s allergies, and attaches a photo', async () => {
    const calls = fakeApi(
      signedIn(['patients.manage']),
      on('GET', `/prescriptions/${rx.id}`, ok(rx)),
      on('POST', `/prescriptions/${rx.id}/attachments`, {
        status: 201,
        body: { id: 'a1', fileName: 'rx.jpg', mediaType: 'image/jpeg', byteSize: 3, createdAt: rx.createdAt },
      }),
    );
    renderApp(`/prescriptions/${rx.id}`);
    expect(await screen.findByRole('heading', { name: 'Prescription B01-RX-2026-000003' })).toBeInTheDocument();
    const allergies = screen.getByRole('note', { name: 'Allergies' });
    expect(allergies).toHaveTextContent('Has recorded allergies');
    expect(allergies).toHaveTextContent('BenzylpenicillinAllergySevereRash as a child');
    expect(allergies).toHaveTextContent('Earlier notes, never checked: Penicillin');
    const items = within(screen.getByRole('table', { name: 'Prescribed medicines' })).getAllByRole('row');
    expect(items[1]).toHaveTextContent('Amoxicillin (any brand)');
    expect(items[1]).toHaveTextContent('500 mg · Three times a day · 7 days');
    expect(screen.getByRole('link', { name: 'Correct' })).toHaveAttribute('href', `/prescriptions/${rx.id}/edit`);

    const user = userEvent.setup();
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'rx.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Attach a photo or scan'), photo);
    await waitFor(() =>
      expect(calls.some((call) => call.method === 'POST' && call.path.includes('/attachments'))).toBe(true),
    );
    const upload = calls.find((call) => call.method === 'POST') as Call;
    expect(upload.path).toBe(`/prescriptions/${rx.id}/attachments?fileName=rx.jpg`);
    expect(upload.headers['Content-Type']).toBe('image/jpeg');

    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Attach a photo or scan'), big);
    expect(await screen.findByText(/The file is larger than 5 MB/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('cancels with a reason, and hides the correction once something was given', async () => {
    const partly: Prescription = {
      ...rx,
      state: 'partly_dispensed',
      items: [{ ...rx.items[0]!, dispensedQuantity: 7, balance: 14 }],
    };
    const calls = fakeApi(
      signedIn(['patients.manage']),
      on('GET', `/prescriptions/${rx.id}`, ok(partly)),
      on('POST', `/prescriptions/${rx.id}/cancel`, () =>
        ok({ ...partly, state: 'cancelled', cancellation: { at: rx.createdAt, by: 'Abebe Kebede', reason: 'Moved' } }),
      ),
    );
    renderApp(`/prescriptions/${rx.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Cancel what is left' }));
    expect(screen.queryByRole('link', { name: 'Correct' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Why is it cancelled?'), 'Moved');
    await user.click(screen.getByRole('button', { name: 'Cancel what is left' }));
    expect(await screen.findByText(/Cancelled by Abebe Kebede: Moved/)).toBeInTheDocument();
    expect(body(calls, 'POST', `/prescriptions/${rx.id}/cancel`)).toEqual({ reason: 'Moved' });
    expect(screen.queryByRole('button', { name: 'Cancel what is left' })).not.toBeInTheDocument();
  });
});
