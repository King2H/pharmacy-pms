import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaxConfiguration, TaxSummary } from '@pms/shared';
import { today } from '../../lib/dates.js';
import { captureDownloads } from '../../tests/downloads.js';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const configuration: TaxConfiguration = {
  today: '2026-05-01',
  regime: 'turnover_tax',
  rates: { vat: '15.00', turnoverTax: '2.00', withholding: { ratePercent: '3.00', threshold: '20000.00' } },
  regimeChanges: [
    {
      id: uuid(1),
      regime: 'turnover_tax',
      effectiveFrom: '2000-01-01',
      status: 'in_force',
      reason: 'Chosen at setup',
      createdBy: null,
      approvedBy: null,
      createdAt: '2026-01-01T08:00:00.000Z',
    },
  ],
  rateChanges: [
    {
      id: uuid(2),
      kind: 'turnover_tax',
      effectiveFrom: '2026-07-08',
      status: 'scheduled',
      ratePercent: '2.50',
      threshold: null,
      reason: 'Proclamation amended',
      createdBy: 'Abebe Kebede',
      approvedBy: 'Hana Tesfaye',
      createdAt: '2026-04-20T08:00:00.000Z',
    },
  ],
};

const approve = async (user: ReturnType<typeof userEvent.setup>, form: HTMLElement) => {
  await user.type(within(form).getByLabelText("Approver's username"), 'hana');
  await user.type(within(form).getByLabelText("Approver's PIN"), '4821');
  await user.type(within(form).getByLabelText('Why it is approved'), 'Adviser confirmed');
};

describe('Tax settings', () => {
  it('shows what is in force and schedules a regime change with a second user’s approval', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['settings.manage', 'finance.manage'] }))),
      on('GET', '/tax/configuration', ok(configuration)),
      on('POST', '/tax/regimes', ok(configuration)),
    );
    renderApp('/tax-settings');
    const user = userEvent.setup();
    const inForce = await screen.findByRole('region', { name: /In force today/ });
    expect(inForce).toHaveTextContent('Turnover tax');
    expect(inForce).toHaveTextContent('3.00 % on payments of 20000.00 or more');
    const changes = screen.getByRole('region', { name: 'Changes' });
    expect(within(changes).getByText('Abebe Kebede, approved by Hana Tesfaye')).toBeInTheDocument();
    expect(within(changes).getAllByRole('button', { name: 'Withdraw' })).toHaveLength(1);
    const head = screen.getByRole('heading', { level: 1, name: 'Tax settings' }).parentElement as HTMLElement;
    expect(within(head).getByRole('link', { name: 'Tax summary' })).toHaveAttribute('href', '/tax-summary');

    const form = screen.getByRole('form', { name: 'Change the tax regime' });
    await user.click(within(form).getByRole('button', { name: 'Schedule the regime' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await approve(user, form);
    await user.click(within(form).getByRole('button', { name: 'Schedule the regime' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        regime: 'vat',
        effectiveFrom: '2026-05-09',
        approval: { username: 'hana', pin: '4821', reason: 'Adviser confirmed' },
      }),
    );
  });

  it('names the earliest day when a date is refused, and withdraws a scheduled change', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['settings.manage'] }))),
      on('GET', '/tax/configuration', ok(configuration)),
      on('POST', '/tax/rates', fail(422, 'TAX_CHANGE_DATE', { reason: 'past', earliest: '2026-05-02' })),
      on('POST', `/tax/rates/${uuid(2)}/withdraw`, ok(configuration)),
    );
    renderApp('/tax-settings');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Change a rate' });
    await user.selectOptions(within(form).getByLabelText('Rate'), 'Withholding');
    await user.type(within(form).getByLabelText('Rate (%)'), '2');
    await user.type(within(form).getByLabelText('Threshold (birr)'), '10000');
    await approve(user, form);
    await user.click(within(form).getByRole('button', { name: 'Schedule the rate' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      /A change starts in the future: .* at the earliest/,
    );
    expect(calls.find((c) => c.path === '/tax/rates')?.body).toMatchObject({
      kind: 'withholding',
      ratePercent: '2',
      threshold: '10000',
    });

    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    const withdraw = screen.getByRole('form', { name: 'Withdraw: Turnover tax rate: 2.50 %' });
    await approve(user, withdraw);
    await user.click(within(withdraw).getByRole('button', { name: 'Withdraw' }));
    await vi.waitFor(() => expect(screen.queryByRole('form', { name: /^Withdraw:/ })).not.toBeInTheDocument());
    expect(calls.find((c) => c.path.endsWith('/withdraw'))?.body).toEqual({
      approval: { username: 'hana', pin: '4821', reason: 'Adviser confirmed' },
    });
  });

  it('lets an auditor read the settings without changing them', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))),
      on('GET', '/tax/configuration', ok(configuration)),
    );
    renderApp('/tax-settings');
    expect(await screen.findByRole('region', { name: 'Changes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });
});

const zero = {
  sales: '0.00',
  returns: '0.00',
  netSales: '0.00',
  outputVat: '0.00',
  inputVat: '0.00',
  vatDifference: '0.00',
  turnoverTax: '0.00',
};

const summary = (overrides: Partial<TaxSummary>): TaxSummary => ({
  from: '2026-05-09',
  to: '2026-06-07',
  regimes: [{ regime: 'turnover_tax', from: '2026-05-09', to: '2026-06-07' }],
  rows: [{ from: '2026-05-09', to: '2026-05-09', ...zero, sales: '45.00', netSales: '45.00', turnoverTax: '0.90' }],
  totals: { ...zero, sales: '45.00', netSales: '45.00', turnoverTax: '0.90' },
  outputVatByRate: [],
  inputVat: { supplierInvoices: '0.00', creditNotes: '0.00', expenses: '0.00', total: '0.00' },
  ...overrides,
});

describe('Tax summary', () => {
  it('shows turnover tax by day, says it is not a return, and asks for a fiscal year by month', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))),
      on('GET', '/tax/summary', ok(summary({}))),
    );
    renderApp('/tax-summary');
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: 'By day' });
    expect(screen.getByRole('note')).toHaveTextContent('not a filed return');
    expect(within(table).getByRole('columnheader', { name: 'Turnover tax' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Output VAT' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'VAT' })).not.toBeInTheDocument();
    expect(calls.find((c) => c.path.startsWith('/tax/summary'))?.path).toMatch(/period=month&calendar=ethiopian/);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Period' }), 'Fiscal year');
    await vi.waitFor(() => expect(calls.at(-1)?.path).toMatch(/period=fiscal_year&calendar=ethiopian&year=\d+$/));
  });

  it('reads any period of the shared choice, a long one by Ethiopian month, and exports it (#140)', async () => {
    const longer = summary({
      from: '2026-05-01',
      to: '2026-06-07',
      rows: [
        { from: '2026-05-01', to: '2026-05-08', ...zero, sales: '10.00', netSales: '10.00', turnoverTax: '0.20' },
        { from: '2026-05-09', to: '2026-06-07', ...zero, sales: '45.00', netSales: '45.00', turnoverTax: '0.90' },
      ],
      totals: { ...zero, sales: '55.00', netSales: '55.00', turnoverTax: '1.10' },
    });
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))),
      on('GET', '/tax/summary', ok(longer)),
    );
    const files = captureDownloads();
    renderApp('/tax-summary');
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: 'By month' });
    expect(within(table).getByRole('columnheader', { name: 'Period' })).toBeInTheDocument();
    expect(within(table).getAllByRole('rowheader')[1]).toHaveTextContent(/^\S+ 2018$/);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Period' }), 'Day');
    await vi.waitFor(() =>
      expect(calls.at(-1)?.path).toBe(`/tax/summary?period=range&calendar=ethiopian&from=${today()}&to=${today()}`),
    );

    await user.click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toEqual(['tax-summary-2026-05-01-2026-06-07.csv']));
    const csv = (await files.text(0)).trimEnd().split('\r\n');
    expect(csv[0]).toBe('Period,Sales,Returns,Net sales,Turnover tax');
    expect(csv[1]).toBe('2026-05-01 – 2026-05-08,10.00,0.00,10.00,0.20');
    expect(csv[2]).toMatch(/^\S+ 2018,45.00,0.00,45.00,0.90$/);
    expect(csv[3]).toBe('Total,55.00,0.00,55.00,1.10');
  });

  it('shows output VAT by rate and input VAT under the VAT regime', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['finance.manage'] }))),
      on(
        'GET',
        '/tax/summary',
        ok(
          summary({
            regimes: [{ regime: 'vat', from: '2026-05-09', to: '2026-06-07' }],
            totals: { ...zero, outputVat: '15.00', inputVat: '6.00', vatDifference: '9.00' },
            outputVatByRate: [
              {
                category: 'standard',
                ratePercent: '15.00',
                sales: '115.00',
                vat: '15.00',
                returns: '0.00',
                returnsVat: '0.00',
              },
            ],
            inputVat: { supplierInvoices: '7.50', creditNotes: '1.50', expenses: '0.00', total: '6.00' },
          }),
        ),
      ),
    );
    renderApp('/tax-summary');
    const vat = await screen.findByRole('region', { name: 'VAT' });
    expect(within(vat).getByRole('rowheader', { name: 'Standard rate' }).closest('tr')).toHaveTextContent('15.00 %');
    expect(within(vat).getByText('Less supplier credit notes').nextSibling).toHaveTextContent('1.50');
    expect(
      within(screen.getByRole('table', { name: 'By day' })).queryByRole('columnheader', { name: 'Turnover tax' }),
    ).not.toBeInTheDocument();
  });
});
