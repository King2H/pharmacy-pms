import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QuarantineLot, SupplierReturn } from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const supplier = { id: uuid(1), code: 'S00001', name: 'Ethio Pharma Import' };
const suppliers = on(
  'GET',
  '/suppliers',
  ok({
    suppliers: [
      {
        ...supplier,
        tin: null,
        licenceNo: null,
        contactName: null,
        phone: null,
        email: null,
        address: null,
        paymentTermsDays: 30,
        notes: null,
        isActive: true,
      },
    ],
    total: 1,
  }),
);
const quarantine = { id: uuid(7), nameEn: 'Quarantine', nameAm: 'ማቆያ', kind: 'quarantine' as const };
const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const recalled: QuarantineLot = {
  lotId: uuid(40),
  location: quarantine,
  product: amoxil,
  batchId: uuid(140),
  batchNo: 'AM40',
  expiryDate: '2027-10-31',
  expiryPrecision: 'month',
  batchStatus: 'recalled',
  reason: 'recalled',
  quantity: 200,
  unitCost: '4.5000',
  source: 'receipt',
  receivedFrom: { type: 'GRN', id: uuid(60), number: 'B01-GRN-2026-000001', party: supplier.name },
};

const supplierReturn: SupplierReturn = {
  id: uuid(90),
  number: 'B01-SUR-2026-000001',
  supplier,
  reason: 'recalled',
  businessDate: '2026-12-10',
  note: null,
  supplierReference: 'RMA-77',
  requestCredit: true,
  quantity: 200,
  value: '900.0000',
  creditDue: '1035.00',
  credited: '675.00',
  createdBy: 'Abebe Kebede',
  createdAt: '2026-12-10T08:00:00.000+03:00',
  creditNotes: [
    {
      id: uuid(95),
      number: 'B01-SCN-2026-000001',
      invoiceNo: 'INV-100',
      amount: '675.00',
      taxAmount: '88.04',
      status: 'posted',
    },
  ],
  lines: [
    {
      lineNo: 1,
      lot: { id: uuid(40), batchId: uuid(140), batchNo: 'AM40', expiryDate: '2027-10-31', expiryPrecision: 'month' },
      product: amoxil,
      location: quarantine,
      quantity: 200,
      unitCost: '4.5000',
      value: '900.0000',
      goodsReceipt: { id: uuid(60), number: 'B01-GRN-2026-000001' },
    },
  ],
} as unknown as SupplierReturn;

describe('returns to suppliers', () => {
  it('lists the returns with what is still due, and offers a new one only to buyers', async () => {
    fakeApi(
      signedIn(['finance.manage']),
      on('GET', '/supplier-returns', ok({ returns: [{ ...supplierReturn, lines: 1 }], total: 1 })),
    );
    renderApp('/supplier-returns');
    const row = await screen.findByRole('row', { name: /B01-SUR-2026-000001/ });
    expect(row).toHaveTextContent('Ethio Pharma Import');
    expect(row).toHaveTextContent('Recalled');
    expect(row).toHaveTextContent('1,035.00');
    expect(row).toHaveTextContent('675.00');
    expect(screen.queryByRole('link', { name: 'Return to a supplier' })).not.toBeInTheDocument();
  });

  it('lists only the chosen supplier’s lots, then posts the return and shows what is still owed', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage', 'costs.view']),
      suppliers,
      on('GET', '/supplier-returns/returnable', ok({ lots: [recalled] })),
      on('POST', '/supplier-returns', { status: 201, body: supplierReturn }),
      on('GET', `/supplier-returns/${supplierReturn.id}`, ok(supplierReturn)),
    );
    renderApp('/supplier-returns/new');
    const user = userEvent.setup();
    expect(
      await screen.findByText('Choose the supplier first: only lots received from them are listed.'),
    ).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Ethio Pharma Import (S00001)' });
    await user.selectOptions(screen.getByLabelText('Supplier'), supplier.id);
    await user.click(await screen.findByLabelText('Take Amoxil AM40'));
    expect(calls.some((call) => call.path === `/supplier-returns/returnable?supplierId=${supplier.id}`)).toBe(true);
    await user.selectOptions(screen.getByLabelText('Reason'), 'recalled');
    await user.type(screen.getByLabelText("Supplier's reference"), 'RMA-77');
    expect(screen.getByLabelText('Ask the supplier for a credit note')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Post the return' }));

    expect(await screen.findByRole('heading', { name: 'Return to supplier B01-SUR-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/supplier-returns')).toEqual({
      supplierId: supplier.id,
      reason: 'recalled',
      supplierReference: 'RMA-77',
      note: '',
      requestCredit: true,
      lines: [{ lotId: uuid(40), locationId: quarantine.id, quantity: 200 }],
    });
    expect(screen.getByRole('status')).toHaveTextContent('The supplier still owes ETB 360.00');
    const notes = screen.getByRole('table', { name: 'Credit notes' });
    expect(within(notes).getByRole('row', { name: /B01-SCN-2026-000001/ })).toHaveTextContent('88.04');
  });

  it('forgets the lots ticked when another supplier is chosen', async () => {
    fakeApi(
      signedIn(['purchasing.manage']),
      suppliers,
      on('GET', '/supplier-returns/returnable', ok({ lots: [{ ...recalled, unitCost: null }] })),
    );
    renderApp('/supplier-returns/new');
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Ethio Pharma Import (S00001)' });
    await user.selectOptions(screen.getByLabelText('Supplier'), supplier.id);
    await user.click(await screen.findByLabelText('Take Amoxil AM40'));
    await user.selectOptions(screen.getByLabelText('Supplier'), '');
    await user.selectOptions(screen.getByLabelText('Supplier'), supplier.id);
    expect(await screen.findByLabelText('Take Amoxil AM40')).not.toBeChecked();
  });

  it('shows the return without money to those who do not see costs', async () => {
    fakeApi(
      signedIn(['reports.stock']),
      on(
        'GET',
        `/supplier-returns/${supplierReturn.id}`,
        ok({ ...supplierReturn, value: null, creditDue: null, credited: null, creditNotes: [] }),
      ),
    );
    renderApp(`/supplier-returns/${supplierReturn.id}`);
    expect(await screen.findByRole('heading', { name: 'Return to supplier B01-SUR-2026-000001' })).toBeInTheDocument();
    expect(screen.queryByText('Credit due')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /AM40/ })).toHaveTextContent('B01-GRN-2026-000001');
  });
});
