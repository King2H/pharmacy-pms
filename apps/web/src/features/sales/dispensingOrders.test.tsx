import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CounterProduct,
  DispensingOrder,
  PaymentMethod,
  PermissionCode,
  Prescription,
  PrescriptionItem,
  Shift,
} from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';
import { notRecorded, recordedAllergies } from '../../tests/allergies.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const shift = {
  id: uuid(41),
  number: 'B01-SHF-2026-000001',
  drawer: { id: uuid(31), name: 'Till 1' },
  status: 'open',
} as Shift;
const cash: PaymentMethod = {
  id: uuid(1),
  code: 'CASH',
  nameEn: 'Cash',
  nameAm: null,
  kind: 'cash',
  requiresReference: false,
  sortOrder: 1,
  isActive: true,
};
const tablet = { id: uuid(53), nameEn: 'Tablet', nameAm: null, factor: 1, price: '2.50' };
const amoxil: CounterProduct = {
  id: uuid(21),
  internalCode: 'P000002',
  brandName: 'Amoxil',
  productClass: 'rx',
  genericId: uuid(70),
  sellable: 34,
  nearestExpiry: '2027-01-31',
  units: [tablet],
};
const item: PrescriptionItem = {
  id: uuid(81),
  lineNo: 1,
  generic: { id: uuid(70), innName: 'Amoxicillin' },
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
};
const prescription: Prescription = {
  id: uuid(80),
  number: 'B01-RX-2026-000001',
  branch: { id: uuid(1), code: 'B01', nameEn: 'Main', nameAm: 'ዋና' },
  patient: {
    id: uuid(82),
    code: 'P000007',
    fullName: 'Almaz Kebede',
    sex: 'female',
    birthDate: '1990-01-01',
    allergyRecord: recordedAllergies,
    earlierAllergyNotes: null,
  },
  prescriber: { id: uuid(83), fullName: 'Dr Dawit Haile', licenceNumber: 'MD-1234' },
  facility: null,
  issueDate: '2026-12-14',
  kind: 'normal',
  serialNumber: null,
  validUntil: '2027-01-13',
  notes: null,
  state: 'open',
  cancellation: null,
  items: [item],
  attachments: [],
  createdAt: '2026-12-14T08:00:00.000Z',
  createdBy: 'tech Bekele',
};
const order = (change: Partial<DispensingOrder> = {}): DispensingOrder => ({
  id: uuid(90),
  number: 'B01-DO-2026-000001',
  status: 'open',
  note: 'Blue shirt',
  prescription: { id: prescription.id, number: prescription.number, kind: 'normal', serialNumber: null },
  patient: { id: uuid(82), code: 'P000007', fullName: 'Almaz Kebede' },
  controlled: false,
  lineCount: 1,
  preparedBy: { id: uuid(95), name: 'Tech Bekele' },
  preparedAt: '2026-12-15T08:00:00.000Z',
  verifiedBy: null,
  verifiedAt: null,
  cancelled: null,
  sale: null,
  counsellingNote: null,
  allergyCheck: null,
  lines: [
    {
      lineNo: 1,
      product: {
        id: amoxil.id,
        internalCode: 'P000002',
        brandName: 'Amoxil',
        productClass: 'rx',
        genericId: amoxil.genericId,
      },
      unit: { id: tablet.id, nameEn: 'Tablet', nameAm: null },
      quantity: 2,
      baseQuantity: 2,
      prescriptionItem: { id: item.id, lineNo: 1 },
    },
  ],
  ...change,
});
const verified = order({
  status: 'verified',
  verifiedBy: { id: uuid(96), name: 'Pharmacist Hana' },
  verifiedAt: '2026-12-15T08:05:00.000Z',
  counsellingNote: 'With food',
});

const body = (calls: Call[], path: string) =>
  calls.filter((call) => call.method === 'POST' && call.path === path).map((call) => call.body);
const twoSteps = (permissions: PermissionCode[], ...more: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions }))),
    ...more,
    on('GET', '/shifts/current', ok({ shift })),
    on('GET', '/counter/settings', ok({ cashRounding: null, discountLimitPercent: '10.00', counterMode: 'two_step' })),
    on('GET', '/payment-methods', ok({ paymentMethods: [cash] })),
    on('GET', `/counter/products/${amoxil.id}`, ok(amoxil)),
    on('GET', `/prescriptions/${prescription.id}`, ok(prescription)),
  );

describe('two-step counter (#113)', () => {
  it('prepares an order from the prescription and sends it to a pharmacist', async () => {
    const summary: Partial<Prescription> = { ...prescription };
    delete summary.items;
    delete summary.attachments;
    delete summary.branch;
    const calls = twoSteps(
      ['pos.sell', 'patients.view'],
      on('GET', '/prescriptions', ok({ prescriptions: [{ ...summary, itemCount: 1 }], total: 1 })),
      on(
        'GET',
        '/products',
        ok({
          products: [{ id: amoxil.id, internalCode: amoxil.internalCode, brandName: amoxil.brandName }],
          total: 1,
          exactMatch: null,
        }),
      ),
      on('POST', '/dispensing-orders', ok(order())),
    );
    renderApp('/dispensing-orders/new');
    const user = userEvent.setup();
    await pick(user, 'Prescription to dispense (F5)', 'almaz', /B01-RX-2026-000001/);
    expect(await screen.findByRole('note', { name: 'Allergies' })).toHaveTextContent(
      'BenzylpenicillinAllergySevereRash as a child',
    );
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    const row = (await screen.findByLabelText('Unit of Amoxil')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('item 1 of the prescription');
    await user.type(screen.getByLabelText('Note'), ' Blue shirt ');
    await user.click(screen.getByRole('button', { name: 'Send for verification' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Order B01-DO-2026-000001 is waiting for a pharmacist.',
    );
    expect(body(calls, '/dispensing-orders')).toEqual([
      {
        note: 'Blue shirt',
        prescriptionId: prescription.id,
        lines: [{ unitId: tablet.id, quantity: 1, prescriptionItemId: item.id }],
      },
    ]);
    expect(screen.queryByLabelText('Unit of Amoxil')).not.toBeInTheDocument();
  });

  it('says there are no orders where the branch takes payment at the counter', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['pos.sell'] }))),
      on(
        'GET',
        '/counter/settings',
        ok({ cashRounding: null, discountLimitPercent: '10.00', counterMode: 'single_step' }),
      ),
    );
    renderApp('/dispensing-orders/new');
    expect(await screen.findByRole('note')).toHaveTextContent('This branch takes payment at the counter');
    expect(screen.queryByLabelText('Add a product (name, code or barcode)')).not.toBeInTheDocument();
  });

  it('starts a pharmacist at the open orders, and everyone else at all of them', async () => {
    const list = ok({ orders: [{ ...order(), counsellingNote: undefined, lines: undefined }], total: 1 });
    const calls = twoSteps(['rx.dispense'], on('GET', '/dispensing-orders', list));
    const { unmount } = renderApp('/dispensing-orders');
    expect(await screen.findByRole('link', { name: 'B01-DO-2026-000001' })).toBeInTheDocument();
    expect(calls.find((call) => call.path.startsWith('/dispensing-orders'))?.path).toContain('status=open');
    expect(screen.queryByRole('link', { name: 'Prepare an order' })).not.toBeInTheDocument();
    unmount();

    const cashier = twoSteps(['pos.sell'], on('GET', '/dispensing-orders', list));
    renderApp('/dispensing-orders');
    expect(await screen.findByRole('link', { name: 'Prepare an order' })).toBeInTheDocument();
    await screen.findByRole('link', { name: 'B01-DO-2026-000001' });
    expect(cashier.find((call) => call.path.startsWith('/dispensing-orders'))?.path).not.toContain('status=');
  });

  it('has the pharmacist verify the order with a counselling note; the cash desk only takes payment', async () => {
    let current = order();
    const calls = twoSteps(
      ['rx.dispense', 'patients.view'],
      on('GET', `/dispensing-orders/${current.id}`, () => ok(current)),
      on('POST', `/dispensing-orders/${current.id}/verify`, () => {
        current = verified;
        return ok(verified);
      }),
    );
    const { unmount } = renderApp(`/dispensing-orders/${current.id}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('note', { name: 'Allergies' })).toHaveTextContent(
      'BenzylpenicillinAllergySevereRash as a child',
    );
    const form = screen.getByRole('form', { name: "Pharmacist's verification" });
    expect(screen.queryByRole('link', { name: 'Dispensing labels' })).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText('Counselling note'), 'With food');
    await user.click(within(form).getByLabelText('I reviewed the recorded allergies above with the patient.'));
    await user.click(within(form).getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: "Pharmacist's verification" })).not.toBeInTheDocument(),
    );
    expect(body(calls, `/dispensing-orders/${current.id}/verify`)).toEqual([
      { counsellingNote: 'With food', allergyCheck: { recordSeen: recordedAllergies.changedAt } },
    ]);
    expect(screen.getByText(/Pharmacist Hana/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Take payment' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dispensing labels' })).toHaveAttribute(
      'href',
      `/dispensing-orders/${current.id}/labels`,
    );
    unmount();

    twoSteps(['pos.sell'], on('GET', `/dispensing-orders/${verified.id}`, ok({ ...verified, patient: null })));
    renderApp(`/dispensing-orders/${verified.id}`);
    expect(await screen.findByRole('link', { name: 'Take payment' })).toHaveAttribute(
      'href',
      `/counter?order=${verified.id}`,
    );
    expect(screen.queryByRole('form', { name: "Pharmacist's verification" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Benzylpenicillin/)).not.toBeInTheDocument();
  });

  it('has the pharmacist record the allergies of a patient never asked before verifying (#160)', async () => {
    const calls = twoSteps(
      ['rx.dispense', 'patients.view'],
      on('GET', `/dispensing-orders/${order().id}`, ok(order())),
      on(
        'GET',
        `/prescriptions/${prescription.id}`,
        ok({ ...prescription, patient: { ...prescription.patient, allergyRecord: notRecorded } }),
      ),
    );
    renderApp(`/dispensing-orders/${order().id}`);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: "Pharmacist's verification" });
    const check = await within(form).findByRole('group', { name: 'Allergy check' });
    expect(within(check).getByRole('alert')).toHaveTextContent("The patient's allergies are not recorded");
    expect(within(check).getByRole('link', { name: 'Record the allergies' })).toHaveAttribute(
      'href',
      `/patients/${prescription.patient.id}/edit#allergies`,
    );
    expect(within(check).queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Verify' }));
    expect(body(calls, `/dispensing-orders/${order().id}/verify`)).toEqual([]);
  });

  it('names a medicine of a generic the patient is allergic to, and verifies it only with a reason and a note', async () => {
    const allergic = {
      ...recordedAllergies,
      entries: [{ ...recordedAllergies.entries[0]!, generic: { id: amoxil.genericId!, innName: 'Amoxicillin' } }],
    };
    const calls = twoSteps(
      ['rx.dispense', 'patients.view'],
      on('GET', `/dispensing-orders/${order().id}`, ok(order())),
      on('POST', `/dispensing-orders/${order().id}/verify`, ok(verified)),
      on(
        'GET',
        `/prescriptions/${prescription.id}`,
        ok({ ...prescription, patient: { ...prescription.patient, allergyRecord: allergic } }),
      ),
    );
    renderApp(`/dispensing-orders/${order().id}`);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: "Pharmacist's verification" });
    const check = await within(form).findByRole('group', { name: 'Allergy check' });
    expect(within(check).getByRole('alert')).toHaveTextContent(
      'Amoxil is Amoxicillin: the patient is recorded as allergic to Amoxicillin (Severe).',
    );
    await user.click(within(check).getByLabelText('I reviewed the recorded allergies above with the patient.'));
    await user.click(within(form).getByRole('button', { name: 'Verify' }));
    expect(within(check).getByText('Choose the reason.')).toBeInTheDocument();
    expect(within(check).getByText('Write a note.')).toBeInTheDocument();
    expect(body(calls, `/dispensing-orders/${order().id}/verify`)).toEqual([]);

    await user.selectOptions(within(check).getByLabelText('Reason'), 'Taken before without a reaction');
    await user.type(within(check).getByLabelText('Note'), 'Took Amoxil in March, no rash');
    await user.click(within(form).getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(body(calls, `/dispensing-orders/${order().id}/verify`)).toHaveLength(1));
    expect(body(calls, `/dispensing-orders/${order().id}/verify`)[0]).toEqual({
      counsellingNote: '',
      allergyCheck: {
        recordSeen: allergic.changedAt,
        override: { reason: 'tolerated_before', note: 'Took Amoxil in March, no rash' },
      },
    });
  });

  it('takes payment for a verified order at the counter, with its lines as verified', async () => {
    const calls = twoSteps(
      ['pos.sell', 'shift.own'],
      on('GET', `/dispensing-orders/${verified.id}`, ok(verified)),
      on(
        'POST',
        `/dispensing-orders/${verified.id}/pay`,
        ok({ id: uuid(61), number: 'B01-SAL-2026-000001', total: '5.00', change: '0.00', lines: [], payments: [] }),
      ),
    );
    renderApp(`/counter?order=${verified.id}`);
    const user = userEvent.setup();
    expect(await screen.findByText(/Paying order B01-DO-2026-000001/)).toHaveTextContent(
      'prescription B01-RX-2026-000001, verified by Pharmacist Hana',
    );
    expect(screen.getByLabelText('Unit of Amoxil')).toBeDisabled();
    expect(screen.getByLabelText('Quantity of Amoxil')).toBeDisabled();
    expect(screen.queryByLabelText('Add a product (name, code or barcode)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hold (F10)' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    await screen.findByText(/B01-SAL-2026-000001/);
    const [paid] = body(calls, `/dispensing-orders/${verified.id}/pay`) as Record<string, unknown>[];
    expect(paid).toMatchObject({ payments: [{ methodId: cash.id, amount: '5.00' }] });
    expect(paid).not.toHaveProperty('lines');
    expect(body(calls, '/sales')).toEqual([]);
    // Taken once from the address, however many times the counter renders before the address is cleared.
    expect(calls.filter((call) => call.path === `/dispensing-orders/${verified.id}`)).toHaveLength(1);
    expect(screen.queryByText(/Paying order/)).not.toBeInTheDocument();
  });

  it('refuses an order the pharmacist has not verified yet', async () => {
    twoSteps(['pos.sell', 'shift.own'], on('GET', `/dispensing-orders/${uuid(90)}`, ok(order())));
    renderApp(`/counter?order=${uuid(90)}`);
    expect(
      await screen.findByText('Order B01-DO-2026-000001 has not been verified by a pharmacist yet.'),
    ).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Order to pay (F5)' })).toBeInTheDocument();
  });
});
