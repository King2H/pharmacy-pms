import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProfitAndLoss, ProfitAndLossDocuments } from '@pms/shared';
import { unzipSync } from 'fflate';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const report = (overrides: Partial<ProfitAndLoss> = {}): ProfitAndLoss => ({
  from: '2026-12-10',
  to: '2027-01-08',
  scope: 'branch',
  branch: { id: uuid(1), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
  costsShown: true,
  revenue: {
    sales: '105.00',
    discounts: '0.00',
    returns: '45.00',
    rounding: '0.00',
    netSales: '60.00',
    outputVat: '0.00',
    netSalesExVat: '60.00',
  },
  costOfSales: '26.00',
  grossProfit: '34.00',
  grossMarginPercent: '56.7',
  stockLosses: {
    lines: [
      { line: 'damage', amount: '8.00' },
      { line: 'expired_disposed', amount: '60.00' },
    ],
    total: '68.00',
  },
  expenses: {
    lines: [{ category: { id: uuid(5), code: 'RENT', nameEn: 'Rent', nameAm: 'የቤት ኪራይ' }, amount: '500.00' }],
    purchaseVat: '0.00',
    total: '500.00',
  },
  netProfit: '-534.00',
  ...overrides,
});

const rowOf = (name: string | RegExp) => screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement;

describe('Profit and loss', () => {
  it('shows the statement for this month, says it is a management report, and exports it', async () => {
    const saved: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved.push(blob as Blob);
      return 'blob:pnl';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all', 'costs.view'] }))),
      on('GET', '/profit-and-loss', ok(report())),
    );
    renderApp('/profit-and-loss');
    const table = await screen.findByRole('table', { name: 'Statement' });
    expect(screen.getByRole('note')).toHaveTextContent('not a statutory financial statement');
    expect(
      within(table)
        .getByRole('rowheader', { name: /Returns/ })
        .closest('tr'),
    ).toHaveTextContent('-45.00');
    expect(rowOf('Gross margin')).toHaveTextContent('56.7 %');
    expect(rowOf('Expired stock destroyed')).toHaveTextContent('-60.00');
    expect(rowOf('Rent')).toHaveTextContent('-500.00');
    expect(rowOf('Net profit')).toHaveTextContent('-534.00');
    expect(calls.find((c) => c.path.startsWith('/profit-and-loss'))?.path).toMatch(
      /from=\d{4}-\d\d-\d\d&to=.*&scope=branch/,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export to Excel' }));
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('profit-and-loss-2026-12-10-2027-01-08-branch.xlsx');
    const sheet = new TextDecoder().decode(
      unzipSync(new Uint8Array(await saved[0]!.arrayBuffer()))['xl/worksheets/sheet1.xml']!,
    );
    expect(sheet).toContain('<v>-534.00</v>');
    vi.restoreAllMocks();
  });

  it('compares with the period before, every branch', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['finance.manage', 'costs.view'] }))),
      on('GET', '/profit-and-loss', (call) =>
        ok(
          call.path.includes('from=2026-11-01')
            ? report({ from: '2026-11-01', to: '2026-11-30', scope: 'all', branch: null, netProfit: '-34.00' })
            : report({ from: '2026-12-01', to: '2026-12-31', scope: 'all', branch: null }),
        ),
      ),
    );
    renderApp('/profit-and-loss');
    const user = userEvent.setup();
    await screen.findByRole('table', { name: 'Statement' });
    await user.selectOptions(screen.getByLabelText('Calendar'), 'Gregorian');
    await user.selectOptions(screen.getByLabelText('Month'), 'December');
    await user.clear(screen.getByLabelText('Year'));
    await user.type(screen.getByLabelText('Year'), '2026');
    await user.selectOptions(screen.getByLabelText('Branches'), 'All branches');
    await user.click(screen.getByLabelText('Compare with the period before'));
    expect(await screen.findByRole('columnheader', { name: 'Period before' })).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('from=2026-12-01&to=2026-12-31&scope=all'))).toBe(true);
    expect(calls.some((c) => c.path.includes('from=2026-11-01&to=2026-11-30&scope=all'))).toBe(true);
    await vi.waitFor(() => expect(rowOf('Net profit')).toHaveTextContent('-34.00'));
    // This period less the one before.
    expect(rowOf('Net profit')).toHaveTextContent('-500.00');
  });

  it('opens a line on its documents, linked to each', async () => {
    const docs: ProfitAndLossDocuments = {
      documents: [
        {
          type: 'disposal',
          id: uuid(7),
          number: 'B01-DSP-2026-000001',
          businessDate: '2026-12-12',
          branchCode: 'B01',
          amount: '60.00',
        },
      ],
      total: 1,
      sum: '60.00',
    };
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all', 'costs.view'] }))),
      on('GET', '/profit-and-loss', ok(report())),
      on('GET', '/profit-and-loss/documents', ok(docs)),
    );
    renderApp('/profit-and-loss');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Expired stock destroyed' }));
    const section = await screen.findByRole('region', { name: 'Documents: Expired stock destroyed' });
    expect(await within(section).findByRole('link', { name: 'B01-DSP-2026-000001' })).toHaveAttribute(
      'href',
      `/disposals/${uuid(7)}`,
    );
    expect(within(section).getByText('1 documents, added up')).toBeInTheDocument();
    expect(calls.find((c) => c.path.startsWith('/profit-and-loss/documents'))?.path).toMatch(
      /line=expired_disposed&page=1&pageSize=50/,
    );
    await user.click(screen.getByRole('button', { name: 'Rent' }));
    await vi.waitFor(() => expect(calls.at(-1)?.path).toMatch(new RegExp(`line=expenses&categoryId=${uuid(5)}`)));
  });

  it('leaves out the cost lines without costs.view', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['finance.manage'] }))),
      on(
        'GET',
        '/profit-and-loss',
        ok(
          report({
            costsShown: false,
            costOfSales: null,
            grossProfit: null,
            grossMarginPercent: null,
            stockLosses: null,
            netProfit: null,
          }),
        ),
      ),
    );
    renderApp('/profit-and-loss');
    await screen.findByRole('table', { name: 'Statement' });
    expect(screen.getByText(/need the permission to see costs/)).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: /Gross profit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: /Net profit/ })).not.toBeInTheDocument();
    expect(rowOf('Expenses')).toHaveTextContent('-500.00');
  });

  it('says what went wrong', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))),
      on('GET', '/profit-and-loss', fail(403, 'FORBIDDEN')),
    );
    renderApp('/profit-and-loss');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
