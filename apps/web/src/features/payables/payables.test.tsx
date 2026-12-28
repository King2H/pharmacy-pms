import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type {
  PayablesResponse,
  SupplierCreditNote,
  SupplierInvoice,
  SupplierInvoiceSummary,
  SupplierPayment,
} from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { captureDownloads } from '../../tests/downloads.js';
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
const bucket = (total: string) => ({
  current: '0.00',
  days1To30: '0.00',
  days31To60: total,
  days61To90: '0.00',
  over90: '0.00',
  total,
});
const payables = (enabled: boolean): PayablesResponse => ({
  asOf: '2026-12-10',
  suppliers: [{ supplier, invoices: 2, ...bucket('26775.00') }],
  totals: bucket('26775.00'),
  withholding: { enabled, ratePercent: '3', threshold: '20000' },
});
const summary = (n: number, overrides: Partial<SupplierInvoiceSummary>): SupplierInvoiceSummary => ({
  id: uuid(n),
  supplier,
  goodsReceipt: { id: uuid(n + 100), number: `B01-GRN-2026-00000${n}` },
  invoiceNo: `INV-${n}`,
  invoiceDate: '2026-10-01',
  dueDate: '2026-10-31',
  subtotal: '900.00',
  taxAmount: '0.00',
  amount: '900.00',
  paid: '0.00',
  credited: '0.00',
  open: '900.00',
  status: 'open',
  daysOverdue: 40,
  ...overrides,
});
const large = summary(10, { subtotal: '22500.00', taxAmount: '3375.00', amount: '25875.00', open: '25875.00' });
const small = summary(11, {});
const unpaid = on('GET', '/supplier-invoices', ok({ invoices: [large, small], total: 2 }));

const payment: SupplierPayment = {
  id: uuid(50),
  number: 'B01-SPY-2026-000001',
  status: 'posted',
  supplier,
  paymentDate: '2026-12-10',
  method: 'cheque',
  reference: 'CHQ-77',
  amount: '26775.00',
  withholdingAmount: '675.00',
  withholdingRate: '3.00',
  paidAmount: '26100.00',
  notes: null,
  allocations: [
    {
      invoiceId: large.id,
      invoiceNo: large.invoiceNo,
      invoiceDate: large.invoiceDate,
      dueDate: large.dueDate,
      amount: '25875.00',
      withholdingAmount: '675.00',
    },
  ],
  createdAt: '2026-12-10T09:00:00+03:00',
  createdBy: 'Finance Officer',
  voidReason: null,
  voidedAt: null,
};

describe('Payables', () => {
  it('shows what is owed by age, for finance and auditors only', async () => {
    fakeApi(signedIn(['reports.all']), on('GET', '/payables', ok(payables(false))));
    renderApp('/payables');
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Ethio Pharma Import/ });
    expect(within(row).getAllByText('ETB 26,775.00')).toHaveLength(2);
    expect(within(table).getByRole('columnheader', { name: '31–60 days' })).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Ethio Pharma Import' })).toHaveAttribute(
      'href',
      `/payables/suppliers/${supplier.id}`,
    );
    // An auditor reads; only finance pays.
    expect(screen.queryByRole('link', { name: 'Pay a supplier' })).not.toBeInTheDocument();
  });

  it('exports the ageing to CSV with figures as numbers, and prints it (#140)', async () => {
    fakeApi(signedIn(['reports.all']), on('GET', '/payables', ok(payables(false))));
    const files = captureDownloads();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp('/payables');
    await screen.findByRole('table');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toEqual([`payables-${payables(false).asOf}.csv`]));
    const csv = await files.text(0);
    expect(csv).toContain('Ethio Pharma Import,S00001,');
    expect(csv).toContain('26775.00');
    expect(csv.trimEnd().split('\r\n').at(-1)).toMatch(/^Total,,,/);
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalled();
  });

  it('keeps people without finance or reports permissions out', async () => {
    fakeApi(signedIn(['purchasing.manage']));
    renderApp('/payables');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });

  it('pays chosen invoices, showing the withholding before saving', async () => {
    let tries = 0;
    const calls = fakeApi(
      signedIn(['finance.manage']),
      suppliers,
      on('GET', `/suppliers/${supplier.id}`, ok(supplier)),
      on('GET', '/payables', ok(payables(true))),
      unpaid,
      // The first cheque number given was taken already (#122): the owner approves taking it again.
      on('POST', '/supplier-payments', () =>
        ++tries === 1
          ? fail(409, 'PAYMENT_REFERENCE_USED', {
              reference: 'CHQ-77',
              document: { type: 'supplier_payment', number: 'B01-SPY-2026-000003' },
            })
          : { status: 201, body: payment },
      ),
      on('GET', `/supplier-payments/${payment.id}`, ok(payment)),
    );
    const { router } = renderApp(`/payables/payments/new?supplier=${supplier.id}`);
    const user = userEvent.setup();
    // The supplier comes from the address (the payables list links here); its name is read back by id.
    await vi.waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveValue('Ethio Pharma Import (S00001)'),
    );
    await user.click(await screen.findByRole('button', { name: 'Record the payment' }));
    expect(await screen.findByText('Choose at least one invoice to settle.')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Settle invoice INV-10'));
    await user.click(screen.getByLabelText('Settle invoice INV-11'));
    const amount = screen.getByLabelText('Amount to settle on INV-11');
    await user.clear(amount);
    await user.type(amount, '901');
    expect(screen.getByText('More than is open on the invoice.')).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, '900');
    const summary = screen.getByLabelText('Payment summary');
    expect(within(summary).getByText('ETB 26,775.00')).toBeInTheDocument();
    expect(within(summary).getByText('ETB 675.00')).toBeInTheDocument();
    expect(within(summary).getByText('ETB 26,100.00')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Method'), 'cheque');
    await user.click(screen.getByRole('button', { name: 'Record the payment' }));
    expect(screen.getByText('Enter the cheque number or transaction id.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    await user.type(screen.getByLabelText('Reference'), 'CHQ-77');
    await user.click(screen.getByRole('button', { name: 'Record the payment' }));
    const prompt = await screen.findByRole('group', { name: 'Take a used reference again' });
    expect(prompt).toHaveTextContent('CHQ-77 was already used by B01-SPY-2026-000003');
    await user.type(within(prompt).getByLabelText("Approver's username"), 'owner');
    await user.type(within(prompt).getByLabelText("Approver's PIN"), '1234');
    await user.type(within(prompt).getByLabelText('Why it is approved'), 'Cheque reissued by the bank');
    await user.click(screen.getByRole('button', { name: 'Record the payment' }));

    expect(await screen.findByRole('heading', { name: `Payment ${payment.number}` })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/payables/payments/${payment.id}`);
    const sent = calls.filter((call) => call.method === 'POST' && call.path === '/supplier-payments');
    expect(sent).toHaveLength(2);
    expect(sent[0]?.body).not.toHaveProperty('referenceApproval');
    // The approved retry is the same payment: it keeps its key (#186).
    expect((sent[1]?.body as { idempotencyKey: string }).idempotencyKey).toBe(
      (sent[0]?.body as { idempotencyKey: string }).idempotencyKey,
    );
    expect(sent[1]?.body).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      supplierId: supplier.id,
      paymentDate: null,
      method: 'cheque',
      reference: 'CHQ-77',
      referenceApproval: { username: 'owner', pin: '1234', reason: 'Cheque reissued by the bank' },
      notes: null,
      withhold: true,
      allocations: [
        { invoiceId: large.id, amount: '25875.00' },
        { invoiceId: small.id, amount: '900' },
      ],
    });
  });

  it('voids a payment with a reason', async () => {
    const voided = { ...payment, status: 'voided' as const, voidReason: 'Entered twice', voidedAt: payment.createdAt };
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on('GET', `/supplier-payments/${payment.id}`, ok(payment)),
      on('POST', `/supplier-payments/${payment.id}/void`, ok(voided)),
    );
    renderApp(`/payables/payments/${payment.id}`);
    const user = userEvent.setup();
    expect(await screen.findByText('ETB 675.00 (3.00%)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Void the payment' }));
    await user.type(screen.getByLabelText('Why is it voided?'), 'Entered twice');
    await user.click(screen.getByRole('button', { name: 'Void it' }));
    await screen.findByRole('button', { name: 'Void the payment' }); // the form closes once voided
    expect(screen.queryByLabelText('Why is it voided?')).not.toBeInTheDocument();
    expect(body(calls, 'POST', `/supplier-payments/${payment.id}/void`)).toEqual({ reason: 'Entered twice' });
  });

  it('adds a credit note to an invoice, no more than is open', async () => {
    const invoice: SupplierInvoice = { ...large, payments: [], creditNotes: [], createdAt: payment.createdAt };
    const note: SupplierCreditNote = {
      id: uuid(60),
      number: 'B01-SCN-2026-000001',
      status: 'posted',
      supplier,
      invoice: { id: large.id, invoiceNo: large.invoiceNo },
      supplierReference: 'CN-9',
      noteDate: '2026-12-10',
      amount: '575.00',
      taxAmount: '75.00',
      reason: 'Two boxes damaged',
      voidReason: null,
      voidedAt: null,
      createdAt: payment.createdAt,
    };
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on('GET', `/supplier-invoices/${large.id}`, ok(invoice)),
      on('POST', '/supplier-credit-notes', { status: 201, body: note }),
    );
    renderApp(`/payables/invoices/${large.id}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Supplier invoice INV-10' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add a credit note' }));
    const form = screen.getByRole('form', { name: 'Add a credit note' });
    await user.type(within(form).getByLabelText('Credit, VAT included'), '25875.01');
    await user.click(within(form).getByRole('button', { name: 'Save the credit note' }));
    expect(await within(form).findByText('More than is open on the invoice.')).toBeInTheDocument();
    expect(within(form).getByText('Required.')).toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Credit, VAT included'));
    await user.type(within(form).getByLabelText('Credit, VAT included'), '575');
    await user.type(within(form).getByLabelText('Of which VAT'), '75');
    await user.type(within(form).getByLabelText("Supplier's credit note no."), 'CN-9');
    await user.type(within(form).getByLabelText('Reason'), 'Two boxes damaged');
    await user.click(within(form).getByRole('button', { name: 'Save the credit note' }));
    expect(await screen.findByText('No credit notes.')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Add a credit note' })).not.toBeInTheDocument();
    expect(body(calls, 'POST', '/supplier-credit-notes')).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      invoiceId: large.id,
      amount: '575',
      taxAmount: '75',
      supplierReference: 'CN-9',
      reason: 'Two boxes damaged',
    });

    // The next credit note is a new document: a new key (#186).
    await user.click(screen.getByRole('button', { name: 'Add a credit note' }));
    const next = screen.getByRole('form', { name: 'Add a credit note' });
    await user.type(within(next).getByLabelText('Credit, VAT included'), '100');
    await user.type(within(next).getByLabelText('Reason'), 'One box short');
    await user.click(within(next).getByRole('button', { name: 'Save the credit note' }));
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.method === 'POST' && call.path === '/supplier-credit-notes')).toHaveLength(2),
    );
    const [first, second] = calls
      .filter((call) => call.method === 'POST' && call.path === '/supplier-credit-notes')
      .map((call) => (call.body as { idempotencyKey: string }).idempotencyKey);
    expect(second).not.toBe(first);
  });
});
