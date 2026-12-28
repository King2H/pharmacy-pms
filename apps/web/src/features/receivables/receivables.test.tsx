import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  Customer,
  CustomerPayment,
  CustomerPaymentReceipt,
  OpenSalesResponse,
  PaymentMethod,
  ReceivablesReport,
} from '@pms/shared';
import { fakeApi, fail, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { captureDownloads } from '../../tests/downloads.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const posts = (calls: Call[], path: string) =>
  calls.filter((call) => call.method === 'POST' && call.path === path).map((call) => call.body);

const method = (n: number, code: string, kind: PaymentMethod['kind'], requiresReference: boolean): PaymentMethod => ({
  id: uuid(n),
  code,
  nameEn: code === 'CASH' ? 'Cash' : code === 'CREDIT' ? 'Customer credit' : 'telebirr',
  nameAm: null,
  kind,
  requiresReference,
  sortOrder: n,
  isActive: true,
});
const cash = method(1, 'CASH', 'cash', false);
const telebirr = method(2, 'TELEBIRR', 'mobile_money', true);
const credit = method(3, 'CREDIT', 'credit', false);
const methods = on('GET', '/payment-methods', ok({ paymentMethods: [cash, telebirr, credit] }));

const clinic: Customer = {
  id: uuid(10),
  code: 'C00001',
  name: 'Bole Clinic',
  tin: null,
  contactName: null,
  phone: null,
  address: null,
  creditLimit: '5000.00',
  paymentTermsDays: 30,
  notes: null,
  isActive: true,
};
const customers = on('GET', '/customers', ok({ customers: [clinic], total: 1, page: 1, pageSize: 10 }));
const account: OpenSalesResponse = {
  customer: { id: clinic.id, code: clinic.code, name: clinic.name, paymentTermsDays: 30 },
  balance: '300.00',
  onAccount: '0.00',
  sales: [
    {
      saleId: uuid(20),
      number: 'B01-SAL-2026-000001',
      businessDate: '2026-10-01',
      dueDate: '2026-10-31',
      credit: '200.00',
      paid: '0.00',
      owed: '200.00',
    },
    {
      saleId: uuid(21),
      number: 'B01-SAL-2026-000002',
      businessDate: '2026-12-01',
      dueDate: '2026-12-31',
      credit: '100.00',
      paid: '0.00',
      owed: '100.00',
    },
  ],
};
const openSales = on('GET', `/customers/${clinic.id}/open-sales`, ok(account));
const ref = ({ id, code, nameEn, nameAm, kind }: PaymentMethod) => ({ id, code, nameEn, nameAm, kind });

const payment: CustomerPayment = {
  id: uuid(30),
  number: 'B01-CPY-2026-000001',
  paymentDate: '2026-12-16',
  customer: { id: clinic.id, code: clinic.code, name: clinic.name },
  method: ref(telebirr),
  reference: 'TX-77',
  amount: '250.00',
  unallocated: '50.00',
  status: 'posted',
  createdAt: '2026-12-16T08:00:00.000Z',
  payer: 'Hana 0911223344',
  notes: null,
  shift: null,
  allocations: [
    {
      saleId: uuid(20),
      saleNumber: 'B01-SAL-2026-000001',
      saleDate: '2026-10-01',
      amount: '200.00',
      counts: true,
      createdAt: '2026-12-16T08:00:00.000Z',
    },
  ],
  customerBalance: '50.00',
  createdBy: { id: uuid(40), name: 'Abebe Kebede' },
  voidReason: null,
  voidDate: null,
  voidedBy: null,
  voidedAt: null,
};

async function findCustomer(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByRole('searchbox', { name: 'Customer' }), 'bole');
  await user.click(await screen.findByRole('button', { name: /Bole Clinic/ }));
}

describe('customer payments', () => {
  it('takes a payment from a customer found by search, to the sales chosen, with its reference', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      customers,
      openSales,
      methods,
      on('POST', '/customer-payments', { status: 201, body: payment }),
      on('GET', `/customer-payments/${payment.id}`, ok(payment)),
    );
    const { router } = renderApp('/customer-payments/new');
    const user = userEvent.setup();
    await findCustomer(user);
    expect(await screen.findByRole('heading', { name: 'Bole Clinic (C00001)' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?customer=${clinic.id}`);
    const method = screen.getByRole('combobox', { name: 'Method' });
    expect(
      within(method)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Cash', 'telebirr']);

    await user.type(screen.getByLabelText(/^Amount/), '400');
    await user.click(screen.getByRole('button', { name: 'Take a payment' }));
    expect(screen.getByText('More than the customer owes (ETB 300.00).')).toBeInTheDocument();
    expect(posts(calls, '/customer-payments')).toEqual([]);

    await user.clear(screen.getByLabelText(/^Amount/));
    await user.type(screen.getByLabelText(/^Amount/), '250');
    // The oldest first, until it runs out.
    const preview = within(screen.getByRole('table', { name: 'Open credit sales' })).getAllByRole('row');
    expect(preview[1]).toHaveTextContent('ETB 200.00ETB 200.00');
    expect(preview[2]).toHaveTextContent('ETB 100.00ETB 50.00');

    await user.selectOptions(method, 'telebirr');
    await user.click(screen.getByLabelText('Choose the sales'));
    await user.click(screen.getByLabelText('Pay sale B01-SAL-2026-000001'));
    await user.click(screen.getByRole('button', { name: 'Take a payment' }));
    expect(screen.getByText('This method needs its transaction reference.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Transaction reference'), 'TX-77');
    await user.type(screen.getByLabelText('Paid by (optional)'), 'Hana 0911223344');
    await user.click(screen.getByRole('button', { name: 'Take a payment' }));

    expect(await screen.findByRole('heading', { name: 'Customer payment B01-CPY-2026-000001' })).toBeInTheDocument();
    expect(posts(calls, '/customer-payments')).toEqual([
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        customerId: clinic.id,
        methodId: telebirr.id,
        amount: '250',
        reference: 'TX-77',
        payer: 'Hana 0911223344',
        notes: null,
        intoDrawer: false,
        paymentDate: null,
        allocations: [{ saleId: uuid(20), amount: '200.00' }],
      },
    ]);
  });

  it('at the counter, takes cash today into the shift, the oldest sales first', async () => {
    const calls = fakeApi(
      signedIn(['pos.sell']),
      customers,
      openSales,
      methods,
      on('POST', '/customer-payments', fail(409, 'PAYMENT_EXCEEDS_BALANCE', { balance: '300.00' })),
    );
    renderApp('/customer-payments/new');
    const user = userEvent.setup();
    expect(await screen.findByText(/cash goes into the drawer of your open shift/)).toBeInTheDocument();
    await findCustomer(user);
    await user.click(await screen.findByRole('button', { name: 'All that is owed' }));
    expect(screen.queryByLabelText('Choose the sales')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Payment date/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/into the drawer/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take a payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('more than the customer owes');
    expect(posts(calls, '/customer-payments')).toEqual([
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        customerId: clinic.id,
        methodId: cash.id,
        amount: '300.00',
        reference: null,
        payer: null,
        notes: null,
        intoDrawer: true,
        paymentDate: null,
        allocations: null,
      },
    ]);
    // Pressed again, it is the same payment: the same key (#186).
    await user.click(screen.getByRole('button', { name: 'Take a payment' }));
    await vi.waitFor(() => expect(posts(calls, '/customer-payments')).toHaveLength(2));
    const [first, again] = posts(calls, '/customer-payments') as { idempotencyKey: string }[];
    expect(again?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it('shows a payment, allocates what it keeps on account and voids it with a reason', async () => {
    let current = payment;
    const calls = fakeApi(
      signedIn(['finance.manage']),
      openSales,
      on('GET', `/customer-payments/${payment.id}`, () => ok(current)),
      on('POST', `/customer-payments/${payment.id}/allocations`, () => {
        current = { ...payment, unallocated: '0.00' };
        return ok(current);
      }),
      on('POST', `/customer-payments/${payment.id}/void`, () => {
        current = { ...current, status: 'voided', voidReason: 'Bounced', voidDate: '2026-12-16' };
        return ok(current);
      }),
    );
    renderApp(`/customer-payments/${payment.id}`);
    const user = userEvent.setup();
    expect(await screen.findByText('telebirr')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Sales it paid' })).getAllByRole('row')[1]).toHaveTextContent(
      'B01-SAL-2026-000001',
    );

    await user.click(screen.getByRole('button', { name: 'Allocate what is on account' }));
    await screen.findByRole('table', { name: 'Open credit sales' });
    await user.click(screen.getByRole('button', { name: 'Allocate' }));
    await waitFor(() =>
      expect(posts(calls, `/customer-payments/${payment.id}/allocations`)).toEqual([{ allocations: null }]),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Allocate what is on account' })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole('button', { name: 'Void' }));
    await user.type(screen.getByLabelText('Reason for the void'), 'Bounced');
    await user.click(screen.getByRole('button', { name: 'Void the payment' }));
    expect(await screen.findByText(/Bounced/)).toBeInTheDocument();
    expect(posts(calls, `/customer-payments/${payment.id}/void`)).toEqual([{ reason: 'Bounced' }]);
    expect(screen.queryByRole('button', { name: 'Void' })).not.toBeInTheDocument();
  });

  it('prints the receipt in Amharic or English, with what is still owed', async () => {
    const receipt: CustomerPaymentReceipt = {
      payment,
      pharmacy: { nameEn: 'Bole Pharmacy', nameAm: 'ቦሌ ፋርማሲ', tin: '0012345678', licenceNo: null },
      branch: { nameEn: 'Main', nameAm: 'ዋና', address: null, phone: null },
      width: '80',
      language: 'am',
    };
    fakeApi(signedIn(['pos.sell']), on('GET', `/customer-payments/${payment.id}/receipt`, ok(receipt)));
    renderApp(`/customer-payments/${payment.id}/receipt`);
    const user = userEvent.setup();
    const printed = await screen.findByLabelText('የታተመው የክፍያ ደረሰኝ');
    expect(printed).toHaveTextContent('ቦሌ ፋርማሲ');
    expect(printed).toHaveTextContent('ክፍያ ተቀብለናል');
    await user.click(screen.getByLabelText('English'));
    const english = screen.getByLabelText('The printed payment receipt');
    expect(english).toHaveTextContent('Payment received');
    expect(english).toHaveTextContent('For sale B01-SAL-2026-000001');
    expect(english).toHaveTextContent('telebirr (TX-77)');
    expect(english).toHaveTextContent('Still owedETB 50.00');
  });
});

describe('receivables', () => {
  const report: ReceivablesReport = {
    asOf: '2026-12-16',
    customers: [
      {
        customer: { id: clinic.id, code: clinic.code, name: clinic.name, paymentTermsDays: 30, creditLimit: '5000.00' },
        buckets: { current: '100.00', days1To30: '0.00', days31To60: '200.00', days61To90: '0.00', over90: '0.00' },
        onAccount: '50.00',
        balance: '250.00',
        oldestDueDate: '2026-10-31',
      },
    ],
    totals: {
      buckets: { current: '100.00', days1To30: '0.00', days31To60: '200.00', days61To90: '0.00', over90: '0.00' },
      onAccount: '50.00',
      balance: '250.00',
    },
  };

  it('ages what each customer owes, searching as typed; only finance takes payments from here', async () => {
    const calls = fakeApi(signedIn(['reports.all']), on('GET', '/receivables', ok(report)));
    renderApp('/receivables');
    const user = userEvent.setup();
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(
      'Bole Clinic C0000130 daysETB 100.00ETB 0.00ETB 200.00ETB 0.00ETB 0.00ETB 50.00ETB 250.00',
    );
    expect(screen.queryByRole('link', { name: 'Take payment' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Customer' }), 'bole');
    await waitFor(() => expect(calls.some((call) => call.path === '/receivables?search=bole')).toBe(true));
  });

  it('exports the ageing with its totals (#140)', async () => {
    fakeApi(signedIn(['reports.all']), on('GET', '/receivables', ok(report)));
    const files = captureDownloads();
    renderApp('/receivables');
    await screen.findByRole('table');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export to CSV' }));
    await waitFor(() => expect(files.names).toEqual([`receivables-${report.asOf}.csv`]));
    const rows = (await files.text(0)).replace('\uFEFF', '').trimEnd().split('\r\n');
    expect(rows[0]).toBe(
      'Customer,Code,Payment terms,Not yet due,1–30 days late,31–60 days late,61–90 days late,Over 90 days late,On account,Owes',
    );
    expect(rows[1]).toBe('Bole Clinic,C00001,30,100.00,0.00,200.00,0.00,0.00,50.00,250.00');
    expect(rows.at(-1)).toMatch(/^Total,,,/);
  });
});
