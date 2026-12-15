import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ControlledRegister, DispensingRecord, Patient, PrescriptionRegister } from '@pms/shared';
import { describe, expect, it } from 'vitest';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const query = (calls: Call[], path: string) =>
  calls
    .filter((call) => call.path.split('?')[0] === path)
    .map((call) => Object.fromEntries(new URLSearchParams(call.path.split('?')[1] ?? '')));

const mst = {
  id: uuid(1),
  internalCode: 'P000007',
  brandName: 'MST',
  strength: '10 mg',
  controlledSchedule: 'narcotic' as const,
};
const batch = { id: uuid(2), batchNo: 'MST1', expiryDate: '2028-01-31', expiryPrecision: 'day' as const };
const sale = { id: uuid(3), number: 'B01-SAL-2026-000010' };
const register: ControlledRegister = {
  from: '2026-12-01',
  to: '2026-12-15',
  products: [
    {
      product: mst,
      opening: 100,
      received: 0,
      issued: 10,
      closing: 90,
      entries: [
        {
          businessDate: '2026-12-10',
          at: '2026-12-10T09:00:00.000+03:00',
          kind: 'sale',
          document: { type: 'SAL', id: sale.id, number: sale.number },
          batch,
          quantityIn: 0,
          quantityOut: 10,
          balance: 90,
          batchBalance: 90,
          party: null,
          reason: null,
          dispensing: {
            sale,
            prescription: { id: uuid(4), number: 'B01-RX-2026-000003', serialNumber: 'CS-000123' },
            patient: {
              id: uuid(5),
              code: 'P000001',
              fullName: 'Tesfaye Alemu',
              idType: 'kebele_id',
              idNumber: 'AA-123456',
            },
            prescriber: { fullName: 'Dr Dawit Haile', licenceNumber: 'MD-1234' },
            verifiedBy: { id: uuid(6), name: 'Hanna' },
          },
          by: 'Hanna',
        },
      ],
    },
  ],
};

const record = (overrides: Partial<DispensingRecord> = {}): DispensingRecord => ({
  sale,
  businessDate: '2026-12-10',
  at: '2026-12-10T09:00:00.000+03:00',
  voided: false,
  prescription: {
    id: uuid(4),
    number: 'B01-RX-2026-000003',
    kind: 'controlled',
    serialNumber: 'CS-000123',
    issueDate: '2026-12-09',
  },
  patient: { id: uuid(5), code: 'P000001', fullName: 'Tesfaye Alemu' },
  prescriber: { fullName: 'Dr Dawit Haile', licenceNumber: 'MD-1234' },
  verifiedBy: { id: uuid(6), name: 'Hanna' },
  lines: [
    {
      product: { id: mst.id, internalCode: mst.internalCode, brandName: 'MST', productClass: 'controlled' },
      baseQuantity: 10,
      itemLineNo: 1,
    },
  ],
  ...overrides,
});
const rxRegister: PrescriptionRegister = {
  from: '2026-12-01',
  to: '2026-12-15',
  total: 2,
  entries: [record({ sale: { id: uuid(7), number: 'B01-SAL-2026-000011' }, voided: true }), record()],
};

const patient: Patient = {
  id: uuid(5),
  code: 'P000001',
  fullName: 'Tesfaye Alemu',
  sex: 'male',
  birthDate: '1966-01-01',
  birthDateEstimated: true,
  phone: null,
  idType: 'kebele_id',
  idNumber: 'AA-123456',
  address: null,
  allergies: 'Penicillin',
  notes: null,
  isActive: true,
};

describe('the registers (#114)', () => {
  it('prints the controlled drug register: balances, and who was given each controlled medicine', async () => {
    const calls = fakeApi(
      signedIn(['rx.controlled']),
      on('GET', '/controlled-register', ok(register)),
      on('GET', '/products', ok({ products: [{ ...mst, productClass: 'controlled' }], total: 1, exactMatch: null })),
    );
    renderApp('/controlled-register?from=2026-12-01');
    const page = await screen.findByRole('region', { name: /MST 10 mg/ });
    expect(page).toHaveTextContent('Narcotic');
    expect(within(page).getByText('Opening balance').nextSibling).toHaveTextContent('100');
    expect(within(page).getByText('Closing balance').nextSibling).toHaveTextContent('90');
    const row = within(page).getByRole('row', { name: /B01-SAL-2026-000010/ });
    expect(row).toHaveTextContent('Dispensed');
    expect(row).toHaveTextContent('Tesfaye Alemu (P000001)');
    expect(row).toHaveTextContent('AA-123456');
    expect(row).toHaveTextContent('serial CS-000123');
    expect(row).toHaveTextContent('licence MD-1234');
    expect(row).toHaveTextContent('Verified by Hanna');
    expect(within(row).getByRole('link', { name: 'B01-SAL-2026-000010' })).toHaveAttribute(
      'href',
      `/sales/${sale.id}/receipt`,
    );
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: /main/i });
    expect(within(menu).getByRole('link', { name: 'Controlled drug register' })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Prescription register' })).toBeInTheDocument();
    expect(query(calls, '/controlled-register')[0]).toEqual({ from: '2026-12-01' });

    // The product is found by keyword, among controlled medicines only.
    await pick(userEvent.setup(), 'Product', 'mst', /^MST/);
    await waitFor(() =>
      expect(query(calls, '/controlled-register').at(-1)).toEqual({ from: '2026-12-01', productId: mst.id }),
    );
    expect(query(calls, '/products')[0]).toMatchObject({ search: 'mst', productClass: 'controlled' });
  });

  it('hides the patient from a reader without patient records', async () => {
    const hidden = structuredClone(register);
    hidden.products[0]!.entries[0]!.dispensing!.patient = null;
    fakeApi(signedIn(['reports.all']), on('GET', '/controlled-register', ok(hidden)));
    renderApp('/controlled-register');
    const row = await screen.findByRole('row', { name: /B01-SAL-2026-000010/ });
    expect(row).toHaveTextContent('Patient not shown');
    expect(row).not.toHaveTextContent('Tesfaye');
  });

  it('lists the prescription register, a voided dispensing marked, filtered by kind', async () => {
    const calls = fakeApi(signedIn(['rx.dispense']), on('GET', '/prescription-register', ok(rxRegister)));
    renderApp('/prescription-register');
    const voided = await screen.findByRole('row', { name: /B01-SAL-2026-000011/ });
    expect(voided).toHaveTextContent('Voided');
    expect(voided).toHaveTextContent('Tesfaye Alemu');
    expect(voided).toHaveTextContent('MST × 10');
    expect(screen.getByRole('row', { name: /B01-SAL-2026-000010/ })).not.toHaveTextContent('Voided');
    expect(screen.getByRole('status')).toHaveTextContent('1–2 of 2');
    await userEvent.setup().selectOptions(screen.getByLabelText('Kind'), 'controlled');
    await waitFor(() => expect(query(calls, '/prescription-register').at(-1)).toMatchObject({ kind: 'controlled' }));
  });

  it("opens a patient's dispensing history from the patients list", async () => {
    fakeApi(
      signedIn(['patients.view']),
      on('GET', '/patients', ok({ patients: [patient], total: 1 })),
      on('GET', `/patients/${patient.id}`, ok(patient)),
      on('GET', `/patients/${patient.id}/dispensing`, ok({ ...rxRegister, from: null, to: null })),
    );
    renderApp('/patients');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Dispensing history of Tesfaye Alemu' }));
    expect(
      await screen.findByRole('heading', { name: 'Dispensing history: Tesfaye Alemu (P000001)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Allergies: Penicillin');
    expect(await screen.findByRole('row', { name: /B01-SAL-2026-000011/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Patient' })).not.toBeInTheDocument();
  });

  it('lists the registers in the clinical menu for those who may read them', async () => {
    fakeApi(signedIn(['pos.sell']), on('GET', '/alerts', ok({ alerts: [] })));
    renderApp('/');
    await screen.findByRole('navigation', { name: /main/i });
    expect(screen.queryByRole('link', { name: 'Controlled drug register' })).not.toBeInTheDocument();
  });
});
