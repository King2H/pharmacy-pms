import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Money, type CounterProduct, type PaymentMethod, type Shift } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';
import {
  addProduct,
  cartTotals,
  discountIssues,
  needsApproval,
  parseDiscount,
  paymentIssues,
  remaining,
  stockLeft,
  type CartLine,
  type PaymentRow,
} from './cart.js';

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
const counter = (...more: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions: ['pos.sell', 'pos.discount', 'shift.own'] }))),
    on('GET', '/shifts/current', ok({ shift })),
    on('GET', '/counter/settings', ok({ cashRounding: null, discountLimitPercent: '10.00' })),
    on('GET', '/payment-methods', ok({ paymentMethods: [cash, telebirr, credit] })),
    on('GET', `/counter/products/${panadol.id}`, ok(panadol)),
    on('GET', `/counter/products/${amoxil.id}`, ok(amoxil)),
    on('GET', `/counter/products/${unpriced.id}`, ok(unpriced)),
    ...more,
  );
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
    expect(screen.queryByRole('button', { name: 'Add Customer credit' })).not.toBeInTheDocument();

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
    found = unpriced;
    await user.type(find, 'vita{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Vitamin C has no priced unit to sell.');
    expect(screen.queryByLabelText('Unit of Vitamin C')).not.toBeInTheDocument();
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
