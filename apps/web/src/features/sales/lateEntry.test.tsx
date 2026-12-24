import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ETHIOPIAN_MONTH_NAMES,
  toEthiopian,
  type CounterProduct,
  type PaymentMethod,
  type PermissionCode,
  type Shift,
} from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';
import { slipNumbers } from './PaperSlipsPage.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const shift = { id: uuid(41), number: 'B01-SHF-2026-000009', drawer: { id: uuid(31), name: 'Till 1' } } as Shift;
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
const panadol: CounterProduct = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Panadol',
  productClass: 'otc',
  genericId: null,
  sellable: 34,
  nearestExpiry: '2027-01-31',
  units: [{ id: uuid(51), nameEn: 'Tablet', nameAm: null, factor: 1, price: '2.50' }],
};
const sold = {
  id: uuid(61),
  number: 'B01-SAL-2026-000042',
  businessDate: '2026-01-10',
  total: '5.00',
  change: '0.00',
  lines: [],
  payments: [],
};

const lateAs = (permissions: PermissionCode[], ...more: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions }))),
    ...more,
    on('GET', '/shifts/current', ok({ shift })),
    on('GET', '/counter/settings', ok({ cashRounding: null, counterMode: 'two_step', discountLimitPercent: '10.00' })),
    on('GET', '/payment-methods', ok({ paymentMethods: [cash] })),
    on('GET', `/counter/products/${panadol.id}`, ok(panadol)),
    on(
      'GET',
      '/products',
      ok({
        products: [{ id: panadol.id, internalCode: panadol.internalCode, brandName: panadol.brandName }],
        total: 1,
        exactMatch: { productId: panadol.id, unitId: panadol.units[0]!.id },
      }),
    ),
  );
const supervisor: PermissionCode[] = ['pos.sell', 'shift.own', 'sales.late_entry', 'patients.view'];
const sent = (calls: Call[]) =>
  calls.filter((call) => call.method === 'POST' && call.path === '/sales/late-entries').map((call) => call.body);

/** Types the date written on the slip, in the user's (Ethiopian) calendar. */
async function slipDate(user: ReturnType<typeof userEvent.setup>, iso: string) {
  const day = toEthiopian(iso);
  const slip = screen.getByRole('group', { name: 'Paper slip' });
  await user.type(within(slip).getByLabelText('Day'), String(day.day));
  await user.selectOptions(within(slip).getByLabelText('Month'), ETHIOPIAN_MONTH_NAMES.en[day.month - 1]!);
  await user.type(within(slip).getByLabelText('Year'), String(day.year));
}

describe('late entry of paper sales', () => {
  it('rings up a slip with its number, date and time, and keeps the day for the next slip', async () => {
    const calls = lateAs(supervisor, on('POST', '/sales/late-entries', ok(sold)));
    renderApp('/late-entries');
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Late entry of paper sales' })).toBeInTheDocument();
    // One step, whatever the counter mode: no dispensing order, prescription, or held sales here.
    expect(screen.queryByLabelText(/Find a dispensing order|Find a prescription/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hold/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Print blank paper slips' })).toHaveAttribute('href', '/paper-slips');

    const find = await screen.findByLabelText('Add a product (name, code or barcode)');
    await user.type(find, '6221234567890{Enter}');
    await screen.findByLabelText('Quantity of Panadol');
    await user.keyboard('{F3}2');

    // Nothing is sent until the slip is complete.
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(screen.getByText('Type the number on the paper slip.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Slip number'), ' P-0007 ');
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(screen.getByText('Give the date and the time written on the slip, such as 14:30.')).toBeInTheDocument();
    await slipDate(user, '2026-01-10');
    await user.type(screen.getByLabelText('Time on the slip (24-hour clock, Addis Ababa)'), '9:15');
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(sent(calls)).toEqual([]);
    await user.clear(screen.getByLabelText('Time on the slip (24-hour clock, Addis Ababa)'));
    await user.type(screen.getByLabelText('Time on the slip (24-hour clock, Addis Ababa)'), '09:15');
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));

    expect(
      await screen.findByText('Slip P-0007 entered as sale B01-SAL-2026-000042 (ETB 5.00), dated 2026-01-10.'),
    ).toBeInTheDocument();
    expect(sent(calls)).toEqual([
      {
        idempotencyKey: expect.any(String),
        lines: [{ unitId: panadol.units[0]!.id, quantity: 2 }],
        payments: [{ methodId: cash.id, amount: '5.00', reference: null, tendered: null }],
        lateEntry: { occurredAt: '2026-01-10T09:15:00+03:00', paperSlip: 'P-0007' },
      },
    ]);
    // The next slip: number and time cleared, the day kept.
    expect(screen.getByLabelText('Slip number')).toHaveValue('');
    expect(screen.getByLabelText('Time on the slip (24-hour clock, Addis Ababa)')).toHaveValue('');
    const slip = screen.getByRole('group', { name: 'Paper slip' });
    expect(within(slip).getByLabelText('Day')).toHaveValue(String(toEthiopian('2026-01-10').day));
  });

  it('refuses a time to come, and says when a slip was already entered or is too old', async () => {
    const tries: number[] = [];
    lateAs(
      supervisor,
      on('POST', '/sales/late-entries', () => {
        tries.push(1);
        return tries.length === 1
          ? fail(409, 'PAPER_SLIP_ENTERED', { number: 'B01-SAL-2026-000040' })
          : fail(422, 'LATE_ENTRY_TIME', { reason: 'too_old', maxDays: 7 });
      }),
    );
    renderApp('/late-entries');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), '6221234567890{Enter}');
    await screen.findByLabelText('Quantity of Panadol');
    await user.type(screen.getByLabelText('Slip number'), 'P-0005');
    await slipDate(user, '2099-01-10');
    await user.type(screen.getByLabelText('Time on the slip (24-hour clock, Addis Ababa)'), '10:00');
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(screen.getByText('That time has not come yet: check the date and time on the slip.')).toBeInTheDocument();
    expect(tries).toEqual([]);

    const slip = screen.getByRole('group', { name: 'Paper slip' });
    await user.clear(within(slip).getByLabelText('Year'));
    await user.type(within(slip).getByLabelText('Year'), String(toEthiopian('2026-01-10').year));
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(
      await screen.findByText('This paper slip was already entered, as sale B01-SAL-2026-000040.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enter the paper sale' }));
    expect(
      await screen.findByText('The time on the slip is in the future, or more than 7 days ago: it cannot be entered.'),
    ).toBeInTheDocument();
  });

  it('is open only to who may enter paper sales', async () => {
    const calls = lateAs(['pos.sell', 'shift.own']);
    renderApp('/late-entries');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
    expect(calls.some((call) => call.path.startsWith('/shifts'))).toBe(false);
  });
});

describe('paper slips', () => {
  it('numbers slips from the first number, keeping its prefix and width, or leaves them blank', () => {
    expect(slipNumbers('P-0098', 3)).toEqual(['P-0098', 'P-0099', 'P-0100']);
    expect(slipNumbers(' 7 ', 2)).toEqual(['7', '8']);
    expect(slipNumbers('', 2)).toEqual([null, null]);
    expect(slipNumbers('A-', 1)).toEqual([null]);
  });

  it('prints blank slips for the counter, with what late entry needs', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['pos.sell'] }))));
    renderApp('/paper-slips');
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Paper sale slips' })).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(4);
    await user.clear(screen.getByLabelText('How many slips'));
    await user.type(screen.getByLabelText('How many slips'), '2');
    await user.type(screen.getByLabelText('First slip number (optional)'), 'P-0011');
    const sheets = screen.getAllByRole('article');
    expect(sheets).toHaveLength(2);
    const second = within(sheets[1]!);
    expect(second.getByText('P-0012')).toBeInTheDocument();
    for (const field of ['Date', 'Time (24-hour clock)', 'Total', 'Paid by', 'Sold by (name and signature)']) {
      expect(sheets[1]).toHaveTextContent(field);
    }
    expect(second.getByText('Not for prescription medicines.')).toBeInTheDocument();
    expect(second.getByText(/Entered as sale/)).toBeInTheDocument();
  });
});
