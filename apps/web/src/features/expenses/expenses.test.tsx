import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Expense, ExpenseCategory, ExpenseListResponse } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const me = '00000000-0000-4000-8000-000000000001';
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const posts = (calls: Call[], path: string) =>
  calls.filter((call) => call.method === 'POST' && call.path === path).map((call) => call.body);

const utilities: ExpenseCategory = {
  id: uuid(1),
  code: 'UTILITIES',
  nameEn: 'Electricity, water and internet',
  nameAm: 'መብራት፣ ውሃና ኢንተርኔት',
  isActive: true,
};
const rent: ExpenseCategory = { id: uuid(2), code: 'RENT', nameEn: 'Rent', nameAm: 'የቤት ኪራይ', isActive: true };
const categories = on('GET', '/expense-categories', ok({ categories: [utilities, rent] }));
const ref = ({ id, code, nameEn, nameAm }: ExpenseCategory) => ({ id, code, nameEn, nameAm });

const expense: Expense = {
  id: uuid(50),
  number: 'B01-EXP-2026-000001',
  status: 'posted',
  expenseDate: '2026-12-16',
  category: ref(utilities),
  payee: 'Ethiopian Electric Utility',
  description: null,
  amount: '1150.00',
  vatAmount: '150.00',
  method: 'cheque',
  reference: '000123',
  fromDrawer: false,
  shift: null,
  createdBy: { id: me, name: 'Abebe Kebede' },
  createdAt: '2026-12-16T08:00:00.000Z',
  voidReason: null,
  voidedBy: null,
  voidedAt: null,
  attachments: [],
};
const drawerExpense: Expense = {
  ...expense,
  id: uuid(51),
  number: 'B01-EXP-2026-000002',
  payee: 'Water delivery',
  amount: '250.00',
  vatAmount: '0.00',
  method: 'cash',
  reference: null,
  fromDrawer: true,
  shift: { id: uuid(60), number: 'B01-SHF-2026-000004' },
};
const list: ExpenseListResponse = {
  expenses: [expense, { ...drawerExpense, category: ref(rent) }],
  total: 2,
  byCategory: [
    { category: ref(rent), count: 1, amount: '15000.00', vatAmount: '0.00' },
    { category: ref(utilities), count: 1, amount: '1150.00', vatAmount: '150.00' },
  ],
  totalAmount: '16150.00',
  totalVat: '150.00',
};

async function pickCategory(user: ReturnType<typeof userEvent.setup>, text: string, name: string) {
  await user.type(screen.getByRole('combobox', { name: 'Category' }), text);
  await user.click(await screen.findByRole('option', { name }));
}

describe('expenses', () => {
  it('lists the period by category, searching the payee as typed', async () => {
    const calls = fakeApi(signedIn(['reports.all']), categories, on('GET', '/expenses', ok(list)));
    renderApp('/expenses');
    const user = userEvent.setup();
    const totals = await screen.findByRole('table', { name: 'Spent by category' });
    expect(
      within(totals)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual([
      'CategoryExpensesAmountVAT',
      'Rent1ETB 15,000.00ETB 0.00',
      'Electricity, water and internet1ETB 1,150.00ETB 150.00',
      'TotalETB 16,150.00ETB 150.00',
    ]);
    const table = screen.getByRole('table', { name: 'Expenses' });
    expect(within(table).getByRole('link', { name: expense.number })).toHaveAttribute(
      'href',
      `/expenses/${expense.id}`,
    );
    expect(within(table).getByText('Cash · from the drawer')).toBeInTheDocument();
    expect(within(table).getByText('Cheque · 000123')).toBeInTheDocument();
    // A reader records nothing.
    expect(screen.queryByRole('link', { name: 'Record an expense' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Payee, number or reference'), 'telecom');
    await vi.waitFor(() => expect(calls.some((call) => call.path.includes('payee=telecom'))).toBe(true));
    await user.selectOptions(screen.getByLabelText('Status'), 'all');
    await vi.waitFor(() => expect(calls.at(-1)?.path).toContain('status=all'));
  });

  it('records a cheque expense with its reference, for finance', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      categories,
      on('POST', '/expenses', { status: 201, body: expense }),
      on('GET', `/expenses/${expense.id}`, ok(expense)),
    );
    const { router } = renderApp('/expenses/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Record an expense' }));
    expect(screen.getByText('Choose the category')).toBeInTheDocument();
    expect(screen.getByText('An amount in birr above zero, up to 2 decimal places.')).toBeInTheDocument();

    await pickCategory(user, 'water', 'Electricity, water and internet (UTILITIES)');
    await user.type(screen.getByLabelText('Paid to'), 'Ethiopian Electric Utility');
    await user.type(screen.getByLabelText('Amount'), '1150');
    await user.type(screen.getByLabelText('VAT on the invoice (optional)'), '1150');
    expect(screen.getByText('The VAT is less than the amount.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('VAT on the invoice (optional)'));
    await user.type(screen.getByLabelText('VAT on the invoice (optional)'), '150');
    await user.selectOptions(screen.getByLabelText('Paid by'), 'cheque');
    expect(screen.queryByLabelText(/counter drawer/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record an expense' }));
    expect(screen.getByText('Enter the cheque number or transaction id.')).toBeInTheDocument();
    expect(posts(calls, '/expenses')).toEqual([]);
    await user.type(screen.getByLabelText('Reference'), '000123');
    await user.click(screen.getByRole('button', { name: 'Record an expense' }));

    expect(await screen.findByRole('heading', { name: `Expense ${expense.number}` })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/expenses/${expense.id}`);
    expect(posts(calls, '/expenses')).toEqual([
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        categoryId: utilities.id,
        payee: 'Ethiopian Electric Utility',
        description: null,
        amount: '1150',
        vatAmount: '150',
        method: 'cheque',
        reference: '000123',
        fromDrawer: false,
        expenseDate: null,
      },
    ]);
  });

  it('lets a cashier record only cash from the drawer of their shift', async () => {
    const calls = fakeApi(
      signedIn(['pos.sell', 'shift.own', 'expenses.record']),
      categories,
      on('POST', '/expenses', ({ body }) =>
        (body as { amount: string }).amount === '5000'
          ? fail(409, 'CASH_INSUFFICIENT', { available: '1000.00' })
          : { status: 201, body: drawerExpense },
      ),
      on('GET', `/expenses/${drawerExpense.id}`, ok(drawerExpense)),
    );
    renderApp('/expenses/new');
    const user = userEvent.setup();

    expect(
      await screen.findByText(/You record cash paid from the drawer of your open shift today/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Paid by')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Date paid/)).not.toBeInTheDocument();
    await pickCategory(user, 'water', 'Electricity, water and internet (UTILITIES)');
    await user.type(screen.getByLabelText('Paid to'), 'Water delivery');
    await user.type(screen.getByLabelText('Amount'), '5000');
    await user.click(screen.getByRole('button', { name: 'Record an expense' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The drawer should not hold that much cash');
    await user.clear(screen.getByLabelText('Amount'));
    await user.type(screen.getByLabelText('Amount'), '250');
    await user.click(screen.getByRole('button', { name: 'Record an expense' }));

    expect(await screen.findByText('Cash · from the drawer of shift B01-SHF-2026-000004')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to my shift' })).toHaveAttribute('href', '/shift');
    expect(screen.queryByRole('button', { name: 'Void the expense' })).not.toBeInTheDocument();
    expect(posts(calls, '/expenses').at(-1)).toMatchObject({ method: 'cash', reference: null, fromDrawer: true });
    // The refused press made nothing, so the corrected one keeps the form's key (#186).
    const [refused, recorded] = posts(calls, '/expenses') as { idempotencyKey: string }[];
    expect(recorded?.idempotencyKey).toBe(refused?.idempotencyKey);
  });

  it('voids an expense with a reason, and keeps receipts with it', async () => {
    const voided: Expense = {
      ...expense,
      status: 'voided',
      voidReason: 'Paid twice',
      voidedBy: { id: me, name: 'Abebe Kebede' },
    };
    let current = drawerExpense;
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on('GET', `/expenses/${drawerExpense.id}`, () => ok(current)),
      on('POST', `/expenses/${drawerExpense.id}/void`, () => {
        current = { ...drawerExpense, ...voided, id: drawerExpense.id };
        return ok(current);
      }),
    );
    renderApp(`/expenses/${drawerExpense.id}`);
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Attach a photo or scan of the receipt')).toBeInTheDocument();
    expect(screen.getByText('No receipt photo yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Void the expense' }));
    expect(
      screen.getByText('Cash paid from a drawer goes back into the shift while it is still open.'),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Why is it voided?'), 'Paid twice');
    await user.click(screen.getByRole('button', { name: 'Void it' }));
    expect(await screen.findByText('Paid twice · Abebe Kebede')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void the expense' })).not.toBeInTheDocument();
    expect(posts(calls, `/expenses/${drawerExpense.id}/void`)).toEqual([{ reason: 'Paid twice' }]);
  });

  it('keeps the categories in both languages; a code is taken once', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      categories,
      on('POST', '/expense-categories', ({ body }) =>
        (body as { code: string }).code === 'RENT'
          ? fail(409, 'ALREADY_EXISTS', { field: 'code' })
          : { status: 201, body: { ...rent, id: uuid(3), code: 'BANK_FEES', nameEn: 'Bank fees', nameAm: null } },
      ),
    );
    renderApp('/expense-categories');
    const user = userEvent.setup();
    expect(await screen.findByRole('cell', { name: 'Electricity, water and internet' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add a category' }));
    await user.type(screen.getByLabelText('Code'), 'rent');
    await user.type(screen.getByLabelText('Name in English'), 'Rent again');
    await user.click(screen.getByRole('button', { name: 'Add a category' }));
    expect(await screen.findByText('A category has this code already.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), 'bank_fees');
    await user.clear(screen.getByLabelText('Name in English'));
    await user.type(screen.getByLabelText('Name in English'), 'Bank fees');
    await user.click(screen.getByRole('button', { name: 'Add a category' }));
    await vi.waitFor(() => expect(screen.queryByLabelText('Code')).not.toBeInTheDocument());
    expect(posts(calls, '/expense-categories').at(-1)).toEqual({
      code: 'BANK_FEES',
      nameEn: 'Bank fees',
      nameAm: null,
    });
  });
});
