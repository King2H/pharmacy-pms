import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BatchSales, SaleTrace } from '@pms/shared';
import { captureDownloads } from '../../tests/downloads.js';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));

const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const batchRef = { id: uuid(30), batchNo: 'AM2301', expiryDate: '2028-03-31', expiryPrecision: 'month' as const };
const patient = { id: uuid(71), code: 'P000007', fullName: 'Almaz Kebede', phone: '0911000000' };

const sales = (patientsShown: boolean): BatchSales => ({
  batch: { ...batchRef, product: amoxil },
  linkedBatches: [],
  sales: [
    {
      sale: { id: uuid(61), number: 'B01-SAL-2026-000009' },
      businessDate: '2026-12-15',
      given: 5,
      returned: 5,
      batchNos: ['AM2301'],
      voided: true,
      customer: { id: uuid(80), code: 'C0001', name: 'Abebe Clinic', phone: '0912000000' },
      prescription: null,
      patient: null,
    },
    {
      sale: { id: uuid(62), number: 'B01-SAL-2026-000007' },
      businessDate: '2026-12-14',
      given: 6,
      returned: 2,
      batchNos: ['AM2301'],
      voided: false,
      customer: null,
      prescription: { id: uuid(70), number: 'B01-RX-2026-000003' },
      patient: patientsShown ? patient : null,
    },
  ],
  totals: { given: 11, returned: 7, net: 4 },
  patientsShown,
});

const trace: SaleTrace = {
  sale: { id: uuid(62), number: 'B01-SAL-2026-000007', businessDate: '2026-12-14' },
  lines: [
    {
      lineNo: 1,
      product: amoxil,
      lots: [
        {
          lotId: uuid(40),
          batch: { ...batchRef, id: uuid(31), batchNo: 'AM2299', expiryDate: '2027-01-31' },
          quantity: 4,
          source: 'opening',
          document: { type: 'OPN', id: uuid(51), number: 'B01-OPN-2026-000001', party: null },
          receipts: [],
        },
        {
          lotId: uuid(41),
          batch: batchRef,
          quantity: 2,
          source: 'receipt',
          document: { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' },
          receipts: [
            {
              document: { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' },
              receivedOn: '2026-12-01',
              supplier: { id: uuid(90), code: 'S0001', name: 'Ethio Pharma Import' },
              supplierInvoiceNo: 'INV-9',
            },
          ],
        },
      ],
    },
  ],
};

describe('batch trace (#140)', () => {
  it('lists the sales of a batch with the patients, for a pharmacist', async () => {
    fakeApi(signedIn(['batches.block', 'patients.view']), on('GET', `/batches/${uuid(30)}/sales`, ok(sales(true))));
    renderApp(`/batches/${uuid(30)}/sales`);
    expect(await screen.findByRole('heading', { name: 'Sales of batch AM2301 of Amoxil' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 sales: 11 base units given, 7 back, 4 still with customers.',
    );
    const dispensed = screen.getByRole('row', { name: /B01-SAL-2026-000007/ });
    expect(within(dispensed).getByRole('link', { name: 'Almaz Kebede' })).toHaveAttribute(
      'href',
      `/patients/${uuid(71)}/dispensing`,
    );
    expect(dispensed).toHaveTextContent('0911000000');
    expect(within(dispensed).getByRole('link', { name: 'B01-SAL-2026-000007' })).toHaveAttribute(
      'href',
      `/sales/${uuid(62)}/trace`,
    );
    const voided = screen.getByRole('row', { name: /B01-SAL-2026-000009/ });
    expect(voided).toHaveTextContent('Voided');
    expect(voided).toHaveTextContent('Abebe Clinic · 0912000000');
    expect(screen.queryByText('Patients are shown only to those who may see patients.')).not.toBeInTheDocument();
  });

  it('hides the patients from a reader who may not see them, on screen and in the export', async () => {
    fakeApi(signedIn(['reports.all']), on('GET', `/batches/${uuid(30)}/sales`, ok(sales(false))));
    const files = captureDownloads();
    renderApp(`/batches/${uuid(30)}/sales`);
    expect(await screen.findByText('Patients are shown only to those who may see patients.')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Patient' })).not.toBeInTheDocument();
    const dispensed = screen.getByRole('row', { name: /B01-SAL-2026-000007/ });
    expect(within(dispensed).queryByRole('link', { name: 'B01-RX-2026-000003' })).not.toBeInTheDocument();
    expect(dispensed).toHaveTextContent('B01-RX-2026-000003');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toEqual(['batch-AM2301-sales.csv']));
    const csv = await files.text(0);
    expect(csv).toContain('B01-SAL-2026-000009');
    expect(csv).toContain('Abebe Clinic');
    expect(csv).not.toContain('Patient');
  });

  it('is not open to a reader who neither looks after stock nor audits', async () => {
    fakeApi(signedIn(['pos.sell', 'patients.view']));
    renderApp(`/batches/${uuid(30)}/sales`);
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });

  it('follows a sale back to its batches, documents and suppliers', async () => {
    fakeApi(signedIn(['inventory.adjust']), on('GET', `/sales/${uuid(62)}/trace`, ok(trace)));
    const files = captureDownloads();
    renderApp(`/sales/${uuid(62)}/trace`);
    expect(
      await screen.findByRole('heading', { name: 'Where sale B01-SAL-2026-000007 came from' }),
    ).toBeInTheDocument();
    const opening = screen.getByRole('row', { name: /AM2299/ });
    expect(opening).toHaveTextContent('Opening stock');
    expect(opening).toHaveTextContent('Never received from a supplier at this branch.');
    const received = screen.getByRole('row', { name: /AM2301/ });
    expect(within(received).getByRole('link', { name: 'AM2301' })).toHaveAttribute(
      'href',
      `/batches/${uuid(30)}/sales`,
    );
    expect(within(received).getAllByRole('link', { name: 'B01-GRN-2026-000001' })[0]).toHaveAttribute(
      'href',
      `/goods-receipts/${uuid(50)}`,
    );
    expect(received).toHaveTextContent('invoice INV-9');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toHaveLength(1));
    const csv = await files.text(0);
    expect(csv).toContain('S0001 Ethio Pharma Import');
    expect(csv).toContain('INV-9');
    expect(csv).toContain('AM2299');
  });
});
