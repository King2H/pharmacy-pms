import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Money,
  type CounterProduct,
  type Customer,
  type HeldSale,
  type PaymentMethod,
  type PermissionCode,
  type Prescription,
  type PrescriptionItem,
  type Shift,
} from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';
import {
  addProduct,
  cartTotals,
  discountIssues,
  discountText,
  dispensing,
  holdRequest,
  needsApproval,
  parseDiscount,
  paymentIssues,
  recalledCart,
  remaining,
  stockLeft,
  type CartLine,
  type PaymentRow,
} from './cart.js';
import { recordedAllergies } from '../../tests/allergies.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const shift = {
  id: uuid(41),
  number: 'B01-SHF-2026-000001',
  drawer: { id: uuid(31), name: 'Till 1' },
  status: 'open',
} as Shift;
const method = (n: number, code: string, kind: PaymentMethod['kind'], requiresReference = false): PaymentMethod => ({
  id: uuid(n),
  code,
  nameEn: code === 'CASH' ? 'Cash' : code === 'TELEBIRR' ? 'telebirr' : 'Customer credit',
  nameAm: null,
  kind,
  requiresReference,
  sortOrder: n,
  isActive: true,
});
const cash = method(1, 'CASH', 'cash');
const telebirr = method(2, 'TELEBIRR', 'mobile_money', true);
const credit = method(3, 'CREDIT', 'credit');
const tablet = { id: uuid(51), nameEn: 'Tablet', nameAm: null, factor: 1, price: '2.50' };
const strip = { id: uuid(52), nameEn: 'Strip', nameAm: null, factor: 10, price: '24.00' };
const panadol: CounterProduct = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Panadol',
  productClass: 'otc',
  genericId: null,
  sellable: 34,
  nearestExpiry: '2027-01-31',
  units: [tablet, strip],
};
const amoxil: CounterProduct = {
  ...panadol,
  id: uuid(21),
  internalCode: 'P000002',
  brandName: 'Amoxil',
  productClass: 'rx',
  units: [{ ...tablet, id: uuid(53) }],
};
const unpriced: CounterProduct = {
  ...panadol,
  id: uuid(22),
  internalCode: 'P000003',
  brandName: 'Vitamin C',
  units: [],
};

const body = (calls: Call[], path: string) =>
  calls.filter((call) => call.method === 'POST' && call.path === path).map((call) => call.body);
/** The counter for a user with these permissions; the handlers given answer before the usual ones. */
const counterAs = (permissions: PermissionCode[], ...more: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions }))),
    ...more,
    on('GET', '/shifts/current', ok({ shift })),
    on('GET', '/counter/settings', ok({ cashRounding: null, discountLimitPercent: '10.00' })),
    on('GET', '/payment-methods', ok({ paymentMethods: [cash, telebirr, credit] })),
    on('GET', `/counter/products/${panadol.id}`, ok(panadol)),
    on('GET', `/counter/products/${amoxil.id}`, ok(amoxil)),
    on('GET', `/counter/products/${unpriced.id}`, ok(unpriced)),
  );
const counter = (...more: Parameters<typeof fakeApi>) => counterAs(['pos.sell', 'pos.discount', 'shift.own'], ...more);
const search = (product: CounterProduct, unitId: string | null) =>
  on(
    'GET',
    '/products',
    ok({
      products: [{ id: product.id, internalCode: product.internalCode, brandName: product.brandName }],
      total: 1,
      exactMatch: unitId ? { productId: product.id, unitId } : null,
    }),
  );
const sale = (total: string, change: string) =>
  ok({ id: uuid(61), number: 'B01-SAL-2026-000001', total, change, lines: [], payments: [] });

describe('the cart', () => {
  const line = (unit: typeof tablet, quantity: number, discount = ''): CartLine => ({
    product: panadol,
    unitId: unit.id,
    quantity,
    discount,
  });
  const row = (m: PaymentMethod, amount = '', extra: Partial<PaymentRow> = {}): PaymentRow => ({
    method: m,
    amount,
    reference: '',
    payer: '',
    tendered: '',
    ...extra,
  });

  it('adds the scanned unit, or the first, and counts the same unit up', () => {
    const once = addProduct([], panadol, strip.id) as CartLine[];
    expect(once).toEqual([{ product: panadol, unitId: strip.id, quantity: 1, discount: '' }]);
    expect(addProduct(once, panadol, strip.id)).toEqual([
      { product: panadol, unitId: strip.id, quantity: 2, discount: '' },
    ]);
    expect(addProduct(once, panadol, null)).toHaveLength(2);
    expect(addProduct([], unpriced, null)).toBeNull();
  });

  it('takes stock left across every line of the product, in base units', () => {
    const lines = [line(strip, 3), line(tablet, 5)];
    expect(stockLeft(lines, lines[1] as CartLine)).toBe(-1);
    expect(cartTotals(lines, null).total.toFixed()).toBe('84.50');
    expect(cartTotals(lines, '1.00').total.toFixed()).toBe('85.00');
  });

  it('reads a typed discount: a percent with %, birr without, and nothing else', () => {
    expect(parseDiscount(' 5 % ')).toEqual({ percent: '5' });
    expect(parseDiscount('12.50')).toEqual({ amount: '12.50' });
    expect(parseDiscount('')).toBeNull();
    for (const text of ['0%', '100.5%', '0', '-3', 'five']) expect(parseDiscount(text)).toBe('invalid');
  });

  it('takes discounts off the total, flags what is not a discount, and asks for approval above the limit', () => {
    // 3 strips (72) less 10%, 5 tablets (12.50) less 2.50: 64.80 + 10 = 74.80, then 5 birr off the sale.
    const lines = [line(strip, 3, '10%'), line(tablet, 5, '2.50')];
    const totals = cartTotals(lines, null, '5');
    expect([totals.discountTotal.toFixed(), totals.total.toFixed()]).toEqual(['14.70', '69.80']);
    expect(discountIssues(lines, '5', totals)).toEqual({ lines: [false, false], sale: false });
    expect(needsApproval(totals, '30')).toBe(false);
    expect(needsApproval(totals, '10')).toBe(true);
    expect(
      needsApproval(
        cartTotals(
          lines.map((l) => ({ ...l, discount: '' })),
          null,
        ),
        '0',
      ),
    ).toBe(false);

    const wrong = [line(strip, 1, 'ten'), line(tablet, 1, '3')];
    const wrongTotals = cartTotals(wrong, null);
    expect(wrongTotals.total.toFixed()).toBe('26.50'); // neither counts until it is corrected
    expect(discountIssues(wrong, '', wrongTotals)).toEqual({ lines: [true, true], sale: false });
    expect(discountIssues([line(tablet, 1)], '100%', cartTotals([line(tablet, 1)], null, '100%')).sale).toBe(true);
  });

  it('pays the total with a blank single row, and checks split payments', () => {
    const total = Money.of('84.50');
    expect(remaining([row(cash)], total).isZero()).toBe(true);
    expect(paymentIssues([row(cash, '', { tendered: '50' })], total)).toEqual(['tendered']);
    const split = [row(cash, '40'), row(telebirr, '44.50')];
    expect(paymentIssues(split, total)).toEqual([null, 'reference']);
    expect(remaining([row(cash, '40'), row(telebirr, 'x')], total).toFixed()).toBe('44.50');
    expect(paymentIssues([row(cash, '0')], total)).toEqual(['amount']);
  });
});

describe('the counter', () => {
  it('sells by keyboard: scan, quantity, cash with change, and starts the next sale', async () => {
    const calls = counter(search(panadol, strip.id), on('POST', '/sales', sale('48.00', '2.00')));
    renderApp('/counter');
    const user = userEvent.setup();
    const find = await screen.findByLabelText('Add a product (name, code or barcode)');
    await waitFor(() => expect(find).toHaveFocus());
    await user.keyboard('6221234567890{Enter}');
    const quantity = await screen.findByLabelText('Quantity of Panadol');
    expect(screen.getByLabelText('Unit of Panadol')).toHaveValue(strip.id);
    expect(screen.getByText('24 base units')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Customer credit' })).toBeInTheDocument();

    await user.keyboard('{F3}');
    expect(quantity).toHaveFocus();
    await user.keyboard('2{Enter}');
    expect(find).toHaveFocus();
    expect(screen.getByText('14 base units')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Totals')).getByText('ETB 48.00')).toBeInTheDocument();

    await user.keyboard('{F8}');
    expect(screen.getByLabelText('Cash given')).toHaveFocus();
    await user.keyboard('50');
    expect(screen.getByText('Change: ETB 2.00')).toBeInTheDocument();
    await user.keyboard('{Enter}');

    expect(
      await screen.findByText('Sale B01-SAL-2026-000001 completed: ETB 48.00, change ETB 2.00.'),
    ).toBeInTheDocument();
    const [sent] = body(calls, '/sales') as { idempotencyKey: string }[];
    expect(sent).toEqual({
      idempotencyKey: expect.any(String),
      lines: [{ unitId: strip.id, quantity: 2 }],
      payments: [{ methodId: cash.id, amount: '48.00', reference: null, tendered: '50.00' }],
    });
    expect(screen.queryByLabelText('Quantity of Panadol')).not.toBeInTheDocument();
    expect(find).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Print the receipt (F9)' })).toHaveAttribute(
      'href',
      `/sales/${uuid(61)}/receipt?print=1`,
    );
    // F9: the receipt of the sale just made.
    await user.keyboard('{F9}');
    await waitFor(() => expect(calls.some((call) => call.path === `/sales/${uuid(61)}/receipt`)).toBe(true));
  });

  it('splits cash and mobile money, keeps the key on a retry, and refuses a product with no price', async () => {
    let tries = 0;
    const calls = counter(
      search(panadol, null),
      on('GET', '/products', ok({ products: [], total: 0, exactMatch: null })),
      on('POST', '/sales', () => (++tries === 1 ? fail(409, 'SHIFT_NOT_OPEN') : sale('2.50', '0.00'))),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), 'pana{Enter}');
    expect(await screen.findByLabelText('Unit of Panadol')).toHaveValue(tablet.id);

    await user.click(screen.getByRole('button', { name: 'Add telebirr' }));
    await user.type(within(screen.getByRole('group', { name: 'Cash' })).getByLabelText('Amount'), '1');
    const mobile = screen.getByRole('group', { name: 'telebirr' });
    await user.type(within(mobile).getByLabelText('Amount'), '1.50');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(within(mobile).getByRole('alert')).toHaveTextContent('Enter the reference.');
    expect(body(calls, '/sales')).toEqual([]);

    await user.type(within(mobile).getByLabelText('Reference'), 'TX123');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText('You have no open shift here: open one first.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Sale B01-SAL-2026-000001 completed/)).toBeInTheDocument();
    const sent = body(calls, '/sales') as { idempotencyKey: string; payments: unknown }[];
    expect(sent).toHaveLength(2);
    expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey);
    expect(sent[1]?.payments).toEqual([
      { methodId: cash.id, amount: '1.00', reference: null, tendered: null },
      { methodId: telebirr.id, amount: '1.50', reference: 'TX123', tendered: null },
    ]);
  });

  it('sends who paid, and asks for an approval to take a reference already used (#122)', async () => {
    let tries = 0;
    const used = {
      reference: 'TX123',
      field: ['body', 'payments', 0, 'reference'],
      document: { type: 'sale', number: 'B01-SAL-2026-000007' },
      permission: 'payments.reuse_reference',
    };
    const calls = counter(
      search(panadol, null),
      on('POST', '/sales', () =>
        ++tries === 1
          ? fail(409, 'PAYMENT_REFERENCE_USED', used)
          : tries === 2
            ? fail(403, 'APPROVAL_FAILED', { reason: 'not_permitted' })
            : sale('2.50', '0.00'),
      ),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), 'pana{Enter}');
    await screen.findByLabelText('Unit of Panadol');
    // Cash takes no payer; the payment with a reference does.
    expect(within(screen.getByRole('group', { name: 'Cash' })).queryByLabelText(/Paid by/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add telebirr' }));
    await user.type(within(screen.getByRole('group', { name: 'Cash' })).getByLabelText('Amount'), '1');
    const mobile = screen.getByRole('group', { name: 'telebirr' });
    await user.type(within(mobile).getByLabelText('Amount'), '1.50');
    await user.type(within(mobile).getByLabelText('Reference'), 'TX123');
    await user.type(within(mobile).getByLabelText('Paid by (name or phone)'), ' Abebe 0911223344 ');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));

    const prompt = await screen.findByRole('group', { name: 'Take a used reference again' });
    expect(prompt).toHaveTextContent('TX123 was already used by B01-SAL-2026-000007');
    // Without the approval filled in, nothing more is sent.
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(body(calls, '/sales')).toHaveLength(1);
    await user.type(within(prompt).getByLabelText("Approver's username"), 'clerk');
    await user.type(within(prompt).getByLabelText("Approver's PIN"), '1234');
    await user.type(within(prompt).getByLabelText('Why it is approved'), 'Paid twice by mistake');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText('This person may not accept a used reference.')).toBeInTheDocument();
    await user.clear(within(prompt).getByLabelText("Approver's username"));
    await user.type(within(prompt).getByLabelText("Approver's username"), 'boss');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Sale B01-SAL-2026-000001 completed/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Take a used reference again' })).not.toBeInTheDocument();

    const sent = body(calls, '/sales') as { payments: unknown; referenceApproval?: unknown }[];
    expect(sent).toHaveLength(3);
    expect(sent[0]).not.toHaveProperty('referenceApproval');
    expect(sent[0]?.payments).toEqual([
      { methodId: cash.id, amount: '1.00', reference: null, tendered: null },
      { methodId: telebirr.id, amount: '1.50', reference: 'TX123', payer: 'Abebe 0911223344', tendered: null },
    ]);
    expect(sent[2]?.referenceApproval).toEqual({ username: 'boss', pin: '1234', reason: 'Paid twice by mistake' });
  });

  it('takes a line and a sale discount by keyboard, and sends them as typed', async () => {
    const calls = counter(search(panadol, strip.id), on('POST', '/sales', sale('42.20', '0.00')));
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), '6221234567890{Enter}');
    await screen.findByLabelText('Discount on Panadol');
    await user.keyboard('{F3}2{F6}5%{Enter}{F7}2{Enter}');
    const totals = screen.getByLabelText('Totals');
    // 48 less 5% (2.40) less 2 = 43.60: 9.17% off, within the seller's 10%.
    expect(within(totals).getByText('ETB 48.00')).toBeInTheDocument();
    expect(within(totals).getByText('ETB -4.40')).toBeInTheDocument();
    expect(within(totals).getByText('ETB 43.60')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Approval of the discount' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    await screen.findByText(/Sale B01-SAL-2026-000001 completed/);
    expect(body(calls, '/sales')[0]).toMatchObject({
      discount: { amount: '2' },
      lines: [{ unitId: strip.id, quantity: 2, discount: { percent: '5' } }],
      payments: [{ amount: '43.60' }],
    });
    expect(screen.getByLabelText('Discount on the sale')).toHaveValue('');
  });

  it("asks for another user's approval above the seller's limit, and says why one is refused", async () => {
    let tries = 0;
    const calls = counter(
      search(panadol, strip.id),
      on('POST', '/sales', () =>
        ++tries === 1 ? fail(422, 'APPROVAL_FAILED', { reason: 'not_permitted' }) : sale('20.40', '0.00'),
      ),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), '6221234567890{Enter}');
    await user.type(await screen.findByLabelText('Discount on Panadol'), '15%');
    const approval = screen.getByRole('group', { name: 'Approval of the discount' });
    expect(approval).toHaveTextContent('A discount of 15.00% is above your limit of 10.00%.');
    await user.click(screen.getByRole('button', { name: 'Complete sale with this approval' }));
    expect(body(calls, '/sales')).toEqual([]);

    await user.type(within(approval).getByLabelText("Approver's username"), 'senior');
    await user.type(within(approval).getByLabelText("Approver's PIN"), '4821');
    await user.type(within(approval).getByLabelText('Why it is approved'), 'Loyal customer');
    await user.click(screen.getByRole('button', { name: 'Complete sale with this approval' }));
    expect(await screen.findByText('This person may not approve a discount this large here.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete sale with this approval' }));
    await screen.findByText(/Sale B01-SAL-2026-000001 completed/);
    const sent = body(calls, '/sales') as { idempotencyKey: string; approval: unknown }[];
    expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey);
    expect(sent[1]?.approval).toEqual({ username: 'senior', pin: '4821', reason: 'Loyal customer' });
    expect(screen.queryByRole('group', { name: 'Approval of the discount' })).not.toBeInTheDocument();
  });

  it('marks a prescription medicine and says when a product has no price to sell', async () => {
    let found = amoxil;
    counter(on('GET', '/products', () => search(found, null)({ method: 'GET', path: '/products' } as Call) as never));
    renderApp('/counter');
    const user = userEvent.setup();
    const find = await screen.findByLabelText('Add a product (name, code or barcode)');
    await user.type(find, 'amox{Enter}');
    const row = (await screen.findByLabelText('Unit of Amoxil')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Rx')).toBeInTheDocument();
    expect(within(row).getByRole('alert')).toHaveTextContent('needs a prescription: find it with F5');
    found = unpriced;
    await user.type(find, 'vita{Enter}');
    expect(await screen.findByText('Vitamin C has no priced unit to sell.')).toHaveAttribute('role', 'alert');
    expect(screen.queryByLabelText('Unit of Vitamin C')).not.toBeInTheDocument();
  });

  it('sells part on credit to a customer found by search, within what they may still take', async () => {
    let tries = 0;
    const clinic: Customer = {
      id: uuid(71),
      code: 'C00001',
      name: 'Bole Clinic',
      tin: null,
      contactName: null,
      phone: null,
      address: null,
      creditLimit: '200.00',
      paymentTermsDays: 30,
      notes: null,
      isActive: true,
    };
    const calls = counter(
      search(panadol, null),
      on('GET', '/customers', ok({ customers: [clinic], total: 1, page: 1, pageSize: 10 })),
      on(
        'GET',
        `/customers/${clinic.id}/credit`,
        ok({ customerId: clinic.id, creditLimit: '200.00', balance: '199.00', available: '1.00' }),
      ),
      on('POST', '/sales', () => (++tries === 1 ? fail(409, 'CREDIT_LIMIT_EXCEEDED') : sale('2.50', '0.00'))),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), 'pana{Enter}');
    await screen.findByLabelText('Unit of Panadol');

    await user.click(screen.getByRole('button', { name: 'Add Customer credit' }));
    const onCredit = screen.getByRole('group', { name: 'Customer credit' });
    await user.type(within(screen.getByRole('group', { name: 'Cash' })).getByLabelText('Amount'), '1');
    await user.type(within(onCredit).getByLabelText('Amount'), '1.50');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(within(onCredit).getByRole('alert')).toHaveTextContent('Choose the customer who buys on credit.');

    await user.type(within(onCredit).getByLabelText('Credit customer'), 'bole');
    await user.click(await within(onCredit).findByRole('button', { name: /Bole Clinic/ }));
    expect(within(onCredit).getByText('On the account of Bole Clinic (C00001)')).toBeInTheDocument();
    expect(
      await within(onCredit).findByText('Owes ETB 199.00 of a ETB 200.00 limit: ETB 1.00 left.'),
    ).toBeInTheDocument();
    expect(within(onCredit).getByRole('alert')).toHaveTextContent(
      "Only ETB 1.00 is left of this customer's credit limit.",
    );
    expect(body(calls, '/sales')).toEqual([]);

    await user.clear(within(onCredit).getByLabelText('Amount'));
    await user.type(within(onCredit).getByLabelText('Amount'), '1');
    await user.clear(within(screen.getByRole('group', { name: 'Cash' })).getByLabelText('Amount'));
    await user.type(within(screen.getByRole('group', { name: 'Cash' })).getByLabelText('Amount'), '1.50');
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    // Another counter took the credit first: the server says so.
    expect(await screen.findByText('This is more than the customer may still take on credit.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Sale B01-SAL-2026-000001 completed/)).toBeInTheDocument();
    const sent = body(calls, '/sales') as { customerId?: string; payments: unknown }[];
    expect(sent[1]?.customerId).toBe(clinic.id);
    expect(sent[1]?.payments).toEqual([
      { methodId: cash.id, amount: '1.50', reference: null, tendered: null },
      { methodId: credit.id, amount: '1.00', reference: null, tendered: null },
    ]);
    expect(screen.queryByText('On the account of Bole Clinic (C00001)')).not.toBeInTheDocument();
  });

  it('asks for a shift first, and is closed to those who do not sell', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['pos.sell', 'shift.own'] }))),
      on('GET', '/shifts/current', ok({ shift: null })),
    );
    const { unmount } = renderApp('/counter');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Open a shift before selling:');
    expect(within(alert).getByRole('link', { name: 'My shift' })).toHaveAttribute('href', '/shift');
    unmount();

    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))));
    renderApp('/counter');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});

const heldSale = (overrides: Partial<HeldSale> = {}): HeldSale => ({
  id: uuid(71),
  note: 'blue cap',
  heldBy: { id: uuid(81), name: 'Almaz Bekele' },
  heldAt: '2026-12-14T07:00:00+00:00',
  stale: false,
  discount: { percent: '5.00' },
  lines: [
    {
      lineNo: 1,
      product: { id: panadol.id, internalCode: panadol.internalCode, brandName: 'Panadol' },
      unit: { id: strip.id, nameEn: 'Strip', nameAm: null },
      quantity: 2,
      discount: { amount: '3.00' },
    },
    {
      lineNo: 2,
      product: { id: unpriced.id, internalCode: unpriced.internalCode, brandName: 'Vitamin C' },
      unit: { id: uuid(54), nameEn: 'Tablet', nameAm: null },
      quantity: 1,
      discount: null,
    },
  ],
  ...overrides,
});

describe('held sales', () => {
  it('turns the cart into a hold request, and a recalled sale back into a cart', () => {
    expect(discountText(null)).toBe('');
    expect(discountText({ percent: '12.50' })).toBe('12.5%');
    expect(discountText({ amount: '10' })).toBe('10');
    const lines: CartLine[] = [
      { product: panadol, unitId: strip.id, quantity: 2, discount: '3' },
      { product: panadol, unitId: tablet.id, quantity: 1, discount: '' },
    ];
    expect(holdRequest(lines, '5%', '  blue cap ')).toEqual({
      note: 'blue cap',
      discount: { percent: '5' },
      lines: [
        { unitId: strip.id, quantity: 2, discount: { amount: '3' } },
        { unitId: tablet.id, quantity: 1 },
      ],
    });
    expect(holdRequest(lines, 'lots', '')).toBeNull();

    const cart = recalledCart(heldSale(), new Map([[panadol.id, panadol]]));
    expect(cart).toEqual({
      lines: [{ product: panadol, unitId: strip.id, quantity: 2, discount: '3' }],
      saleDiscount: '5%',
      dropped: ['Vitamin C'],
    });
  });

  it('holds the sale with F10 and a note, and recalls it with F1 onto an empty counter, priced again', async () => {
    let held = false;
    const calls = counter(
      search(panadol, strip.id),
      on('POST', '/held-sales', () => {
        held = true;
        return { status: 201, body: heldSale() };
      }),
      on('GET', '/held-sales', () =>
        ok({
          heldSales: held ? [heldSale()] : [],
          total: held ? 1 : 0,
          stale: 0,
          staleAfterDays: 1,
        }),
      ),
      on('POST', `/held-sales/${uuid(71)}/recall`, ok(heldSale())),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    const find = await screen.findByLabelText('Add a product (name, code or barcode)');
    expect(screen.getByRole('button', { name: 'Hold (F10)' })).toBeDisabled();
    await user.type(find, '6221234567890{Enter}');
    await screen.findByLabelText('Discount on Panadol');
    await user.keyboard('{F3}2{F6}3{Enter}{F7}5%{Enter}');

    await user.keyboard('{F10}');
    const noteBox = screen.getByLabelText('Note (optional)');
    expect(noteBox).toHaveFocus();
    await user.keyboard('blue cap{Enter}');
    expect(await screen.findByText(/Sale held: blue cap/)).toBeInTheDocument();
    expect(body(calls, '/held-sales')).toEqual([
      {
        note: 'blue cap',
        discount: { percent: '5' },
        lines: [{ unitId: strip.id, quantity: 2, discount: { amount: '3' } }],
      },
    ]);
    expect(screen.queryByLabelText('Quantity of Panadol')).not.toBeInTheDocument();
    expect(find).toHaveFocus();

    await user.keyboard('{F1}');
    const list = await screen.findByRole('table', { name: 'Held sales' });
    expect(screen.getByLabelText('Find a held sale')).toHaveFocus();
    expect(within(list).getByText('Panadol × 2 Strip, Vitamin C × 1 Tablet')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Recall blue cap' }));

    expect(await screen.findByText(/Recalled: blue cap/)).toBeInTheDocument();
    expect(screen.getByText('No longer sold here, so left out: Vitamin C.')).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity of Panadol')).toHaveValue(2);
    expect(screen.getByLabelText('Discount on Panadol')).toHaveValue('3');
    expect(screen.getByLabelText('Discount on the sale')).toHaveValue('5%');
    expect(screen.queryByRole('table', { name: 'Held sales' })).not.toBeInTheDocument();
    // The products were read again for today's prices and stock.
    expect(calls.filter((call) => call.path === `/counter/products/${panadol.id}`)).toHaveLength(2);
  });

  it('recalls nothing over a sale being rung up, and removes held sales, the stale ones together', async () => {
    const calls = counter(
      search(panadol, strip.id),
      on(
        'GET',
        '/held-sales',
        ok({ heldSales: [heldSale({ stale: true, note: '' })], total: 3, stale: 2, staleAfterDays: 1 }),
      ),
      on('DELETE', `/held-sales/${uuid(71)}`, { status: 204, body: undefined }),
      on('POST', '/held-sales/remove-stale', ok({ removed: 2 })),
    );
    renderApp('/counter');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), '6221234567890{Enter}');
    await screen.findByLabelText('Quantity of Panadol');
    await user.click(screen.getByRole('button', { name: 'Held sales (F1)' }));
    const list = await screen.findByRole('table', { name: 'Held sales' });
    expect(screen.getByText('Hold or complete the sale on the counter before recalling another.')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Recall (no note)' })).toBeDisabled();
    expect(within(list).getByText('Old')).toBeInTheDocument();
    expect(screen.getByText('2 more: narrow the search.')).toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: 'Remove (no note)' }));
    await user.click(screen.getByRole('button', { name: 'Remove them' }));
    await waitFor(() => expect(body(calls, '/held-sales/remove-stale')).toHaveLength(1));
    expect(calls.some((call) => call.method === 'DELETE' && call.path === `/held-sales/${uuid(71)}`)).toBe(true);

    await user.type(screen.getByLabelText('Find a held sale'), 'cap');
    await waitFor(() => expect(calls.some((call) => call.path === '/held-sales?search=cap')).toBe(true));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('table', { name: 'Held sales' })).not.toBeInTheDocument();
  });
});

describe('dispensing a prescription (#112)', () => {
  const amoxicillin = uuid(81);
  const generic = (balance: number, lineNo = 1): PrescriptionItem => ({
    id: uuid(90 + lineNo),
    lineNo,
    generic: { id: amoxicillin, innName: 'Amoxicillin' },
    product: null,
    dose: '500 mg',
    frequency: 'Three times a day',
    duration: '7 days',
    route: null,
    quantity: balance,
    refills: 0,
    dispensedQuantity: 0,
    balance,
    instructions: null,
  });
  const brand: CounterProduct = { ...amoxil, genericId: amoxicillin };
  const cartLine = (product: CounterProduct, quantity: number): CartLine => ({
    product,
    unitId: product.units[0]!.id,
    quantity,
    discount: '',
  });

  it('gives each line from the item that prescribes it while the item has enough left', () => {
    const items = [generic(10), { ...generic(20, 2), generic: null, product: { id: panadol.id } } as PrescriptionItem];
    expect(dispensing([cartLine(brand, 6), cartLine(brand, 4), cartLine(panadol, 3)], items)).toEqual([
      { item: items[0], issue: null },
      { item: items[0], issue: null },
      { item: items[1], issue: null },
    ]);
    expect(dispensing([cartLine(brand, 11)], items)).toEqual([{ item: items[0], issue: 'balance' }]);
    expect(dispensing([cartLine(amoxil, 1), cartLine(panadol, 1)], items.slice(0, 1))).toEqual([
      { item: null, issue: 'prescription' },
      { item: null, issue: null },
    ]);
  });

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
    items: [generic(21)],
    attachments: [],
    createdAt: '2026-12-14T08:00:00.000Z',
    createdBy: 'tech Bekele',
  };
  const summary: Partial<typeof prescription> = { ...prescription };
  delete summary.items;
  delete summary.attachments;
  delete summary.branch;
  const dispensingCounter = (permissions: PermissionCode[]) =>
    counterAs(
      permissions,
      on('GET', `/counter/products/${brand.id}`, ok(brand)),
      search(brand, null),
      on('GET', '/prescriptions', ok({ prescriptions: [{ ...summary, itemCount: 1 }], total: 1 })),
      on('GET', `/prescriptions/${prescription.id}`, ok(prescription)),
      on('POST', '/sales', sale('2.50', '0.00')),
    );

  it("finds the prescription, shows the patient's allergies and has a pharmacist verify it", async () => {
    const calls = dispensingCounter(['pos.sell', 'shift.own', 'patients.view']);
    renderApp('/counter');
    const user = userEvent.setup();
    await pick(user, 'Prescription to dispense (F5)', 'almaz', /B01-RX-2026-000001/);
    expect(await screen.findByRole('note', { name: 'Allergies' })).toHaveTextContent(
      /^Has recorded allergies.*BenzylpenicillinAllergySevereRash as a child/,
    );
    const items = screen.getByRole('table', { name: 'Prescribed items' });
    expect(within(items).getByRole('row', { name: /Amoxicillin/ })).toHaveTextContent('21 base units');

    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    const row = (await screen.findByLabelText('Unit of Amoxil')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('item 1 of the prescription');
    expect(within(items).getByRole('row', { name: /Amoxicillin/ })).toHaveTextContent('1 base unit');

    const verify = screen.getByRole('group', { name: "Pharmacist's verification" });
    await user.type(within(verify).getByLabelText('Pharmacist (username)'), 'pharmacist');
    await user.type(within(verify).getByLabelText("Approver's PIN"), '4821');
    expect(within(verify).queryByLabelText('Why it is approved')).not.toBeInTheDocument();
    // The allergy check (#160): not done, the sale is not sent.
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(screen.getByText('Confirm the allergy check to verify.')).toBeInTheDocument();
    expect(body(calls, '/sales')).toEqual([]);
    const allergyCheck = screen.getByRole('group', { name: 'Allergy check' });
    await user.click(within(allergyCheck).getByLabelText('I reviewed the recorded allergies above with the patient.'));
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    await screen.findByText(/B01-SAL-2026-000001/);
    expect(body(calls, '/sales')).toMatchObject([
      {
        prescriptionId: prescription.id,
        verification: { username: 'pharmacist', pin: '4821' },
        // Amoxil is not of the generic the patient is allergic to: no override.
        allergyCheck: { recordSeen: recordedAllergies.changedAt },
        lines: [{ unitId: brand.units[0]!.id, quantity: 1, prescriptionItemId: prescription.items[0]!.id }],
      },
    ]);
  });

  it('lets a pharmacist dispense without a second user, and hides prescriptions from whoever may not read them', async () => {
    const calls = dispensingCounter(['pos.sell', 'shift.own', 'patients.view', 'rx.dispense']);
    const { unmount } = renderApp('/counter');
    const user = userEvent.setup();
    await pick(user, 'Prescription to dispense (F5)', 'almaz', /B01-RX-2026-000001/);
    await screen.findByRole('table', { name: 'Prescribed items' });
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    await screen.findByLabelText('Unit of Amoxil');
    expect(screen.queryByRole('group', { name: "Pharmacist's verification" })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('I reviewed the recorded allergies above with the patient.'));
    await user.click(screen.getByRole('button', { name: 'Complete sale' }));
    await screen.findByText(/B01-SAL-2026-000001/);
    expect(body(calls, '/sales')[0]).not.toHaveProperty('verification');
    unmount();

    dispensingCounter(['pos.sell', 'shift.own']);
    renderApp('/counter');
    await screen.findByLabelText('Add a product (name, code or barcode)');
    expect(screen.queryByLabelText('Prescription to dispense (F5)')).not.toBeInTheDocument();
  });
});
