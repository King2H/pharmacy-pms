import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Profitability, ProfitabilityDocuments } from '@pms/shared';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const report = (overrides: Partial<Profitability> = {}): Profitability => ({
  from: '2026-12-10',
  to: '2027-01-08',
  scope: 'branch',
  groupBy: 'product',
  branch: { id: uuid(1), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
  rows: [
    {
      key: uuid(2),
      label: 'Cheap',
      labelAm: null,
      detail: 'P-0002',
      netSales: '2.00',
      costOfSales: '6.00',
      grossProfit: '-4.00',
      marginPercent: '-200.0',
    },
    {
      key: uuid(3),
      label: 'Panadol',
      labelAm: null,
      detail: 'P-0001',
      netSales: '60.00',
      costOfSales: '26.00',
      grossProfit: '34.00',
      marginPercent: '56.7',
    },
  ],
  totals: { netSales: '62.00', costOfSales: '32.00', grossProfit: '30.00', marginPercent: '48.4', rounding: '0.00' },
  ...overrides,
});

const names = () =>
  within(screen.getByRole('table', { name: 'Gross profit by Product' }))
    .getAllByRole('rowheader')
    .map((cell) => cell.textContent);

describe('Profitability', () => {
  it('lists the lowest gross profit first, flags what sells below cost, and sorts', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['costs.view'] }))),
      on('GET', '/reports/profitability', ok(report())),
    );
    renderApp('/reports/profitability');
    await screen.findByRole('table', { name: 'Gross profit by Product' });
    expect(names()).toEqual(['Cheap P-0002 Below cost', 'Panadol P-0001', 'Cash rounding', 'Total']);
    expect(screen.getByRole('rowheader', { name: 'Total' }).closest('tr')).toHaveTextContent('48.4 %');
    expect(calls.find((c) => c.path.startsWith('/reports/profitability'))?.path).toMatch(/groupBy=product/);

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Sort by'), 'Highest sales');
    expect(names().slice(0, 2)).toEqual(['Panadol P-0001', 'Cheap P-0002 Below cost']);
  });

  it('exports what is shown to Excel', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:profit');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['costs.view'] }))),
      on('GET', '/reports/profitability', ok(report())),
    );
    renderApp('/reports/profitability');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Export to Excel' }));
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      'profitability-product-2026-12-10-2027-01-08-branch.xlsx',
    );
    vi.restoreAllMocks();
  });

  it('opens a product on its sales and returns, with what each earned and cost', async () => {
    const docs: ProfitabilityDocuments = {
      documents: [
        {
          type: 'sale',
          id: uuid(7),
          number: 'B01-SAL-2026-000001',
          businessDate: '2026-12-12',
          branchCode: 'B01',
          netSales: '90.00',
          costOfSales: '40.00',
          grossProfit: '50.00',
        },
      ],
      total: 1,
      netSales: '90.00',
      costOfSales: '40.00',
      grossProfit: '50.00',
    };
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['costs.view'] }))),
      on('GET', '/reports/profitability', ok(report())),
      on('GET', '/reports/profitability/documents', ok(docs)),
    );
    renderApp('/reports/profitability');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Panadol' }));
    const section = await screen.findByRole('region', { name: 'Documents: Panadol' });
    expect(await within(section).findByRole('link', { name: 'B01-SAL-2026-000001' })).toHaveAttribute(
      'href',
      `/sales/${uuid(7)}/receipt`,
    );
    expect(calls.find((c) => c.path.startsWith('/reports/profitability/documents'))?.path).toMatch(
      new RegExp(`groupBy=product&key=${uuid(3)}&page=1`),
    );
  });
});
