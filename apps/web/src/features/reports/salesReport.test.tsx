import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SalesReport, SalesReportDocuments } from '@pms/shared';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const figures = { discounts: '0.00', vat: '0.00', returnCount: 0 };

const report = (overrides: Partial<SalesReport> = {}): SalesReport => ({
  from: '2026-12-10',
  to: '2027-01-08',
  scope: 'branch',
  groupBy: 'day',
  branch: { id: uuid(1), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
  ownSalesOnly: false,
  rows: [
    {
      key: '2026-12-12',
      label: '2026-12-12',
      labelAm: null,
      detail: null,
      sales: '105.00',
      returns: '45.00',
      netSales: '60.00',
      saleCount: 2,
      ...figures,
      returnCount: 1,
    },
    {
      key: '2026-12-13',
      label: '2026-12-13',
      labelAm: null,
      detail: null,
      sales: '45.00',
      returns: '0.00',
      netSales: '45.00',
      saleCount: 1,
      ...figures,
    },
  ],
  totals: {
    sales: '150.00',
    returns: '45.00',
    rounding: '0.00',
    netSales: '105.00',
    saleCount: 3,
    ...figures,
    returnCount: 1,
  },
  voided: { count: 1, amount: '45.00' },
  methods: [
    {
      method: { id: uuid(9), code: 'CASH', nameEn: 'Cash', nameAm: 'ጥሬ ገንዘብ', kind: 'cash' },
      taken: '195.00',
      voided: '45.00',
      refunded: '45.00',
      net: '105.00',
    },
  ],
  customerPayments: '0.00',
  ...overrides,
});

const rowOf = (name: string | RegExp) => screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement;

describe('Sales report', () => {
  it('shows the period by day with totals and takings, and exports it as CSV', async () => {
    const saved: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved.push(blob as Blob);
      return 'blob:sales';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.all'] }))),
      on('GET', '/reports/sales', ok(report())),
    );
    renderApp('/reports/sales');
    const table = await screen.findByRole('table', { name: 'Sales by Day' });
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(rowOf('Total')).toHaveTextContent('105.00');
    expect(screen.getByText(/Voided sales, in no row: 1/)).toBeInTheDocument();
    expect(rowOf('Cash')).toHaveTextContent('195.00');
    expect(screen.getByLabelText('Branches')).toBeInTheDocument();
    expect(calls.find((c) => c.path.startsWith('/reports/sales'))?.path).toMatch(/scope=branch&groupBy=day/);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export to CSV' }));
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('sales-day-2026-12-10-2027-01-08-branch.csv');
    const csv = await saved[0]!.text();
    expect(csv).toContain('2026-12-12,,105.00,0.00,45.00,60.00,0.00,2,1');
    expect(csv).toContain('Total,,150.00,0.00,45.00,105.00,0.00,3,1');
    vi.restoreAllMocks();
  });

  it('groups by another column and opens a row on its documents', async () => {
    const byCategory = report({
      groupBy: 'category',
      rows: [
        {
          key: uuid(5),
          label: 'Medicine',
          labelAm: 'መድኃኒት',
          detail: 'medicine',
          sales: '150.00',
          returns: '45.00',
          netSales: '105.00',
          saleCount: 3,
          ...figures,
          returnCount: 1,
        },
        {
          key: 'none',
          label: '',
          labelAm: null,
          detail: null,
          sales: '0.00',
          returns: '0.00',
          netSales: '0.00',
          saleCount: 0,
          ...figures,
        },
      ],
    });
    const docs: SalesReportDocuments = {
      documents: [
        {
          type: 'sale',
          id: uuid(7),
          number: 'B01-SAL-2026-000001',
          businessDate: '2026-12-12',
          branchCode: 'B01',
          seller: 'Almaz',
          amount: '90.00',
        },
        {
          type: 'sale_return',
          id: uuid(8),
          number: 'B01-RET-2026-000001',
          businessDate: '2026-12-12',
          branchCode: 'B01',
          seller: 'Almaz',
          amount: '-45.00',
        },
      ],
      total: 60,
      sum: '45.00',
    };
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['finance.manage'] }))),
      on('GET', '/reports/sales', (call) => ok(call.path.includes('groupBy=category') ? byCategory : report())),
      on('GET', '/reports/sales/documents', ok(docs)),
    );
    renderApp('/reports/sales');
    const user = userEvent.setup();
    await screen.findByRole('table', { name: 'Sales by Day' });
    await user.selectOptions(screen.getByLabelText('Group by'), 'Category');
    await screen.findByRole('table', { name: 'Sales by Category' });
    expect(screen.getByRole('button', { name: 'No category' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Medicine' }));
    const section = await screen.findByRole('region', { name: 'Documents: Medicine' });
    expect(await within(section).findByRole('link', { name: 'B01-SAL-2026-000001' })).toHaveAttribute(
      'href',
      `/sales/${uuid(7)}/receipt`,
    );
    expect(within(section).getByText('B01-RET-2026-000001')).toBeInTheDocument();
    expect(calls.find((c) => c.path.startsWith('/reports/sales/documents'))?.path).toMatch(
      new RegExp(`groupBy=category&key=${uuid(5)}&page=1&pageSize=50`),
    );
    // Its pages (#222): a smaller page starts again at the first, and Next reads the second.
    const documents = () => calls.filter((c) => c.path.startsWith('/reports/sales/documents')).map((c) => c.path);
    await user.click(within(section).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(documents().at(-1)).toMatch(/page=2&pageSize=50/));
    await user.selectOptions(within(section).getByRole('combobox', { name: 'Rows per page' }), '20');
    await waitFor(() => expect(documents().at(-1)).toMatch(/page=1&pageSize=20/));
    expect(within(section).getByRole('status')).toHaveTextContent('1–20 of 60');
  });

  it('shows a seller their own sales, with no choice of branches', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['pos.sell'] }))),
      on('GET', '/reports/sales', ok(report({ ownSalesOnly: true }))),
    );
    renderApp('/reports/sales');
    expect(await screen.findByRole('note')).toHaveTextContent('Your own sales only.');
    expect(screen.queryByLabelText('Branches')).not.toBeInTheDocument();
  });
});
