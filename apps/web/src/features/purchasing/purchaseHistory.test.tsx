import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import {
  ethiopianFiscalYear,
  pnlPeriodRange,
  toEthiopian,
  type CostPoint,
  type ProductPurchaseCosts,
  type PurchaseHistoryLine,
} from '@pms/shared';
import { today } from '../../lib/dates.js';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { captureDownloads } from '../../tests/downloads.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const historyCalls = (calls: Call[]) => calls.filter((c) => c.path.startsWith('/purchase-history'));
/** What the last request for the history asked for. */
const asked = (calls: Call[]) =>
  Object.fromEntries(new URLSearchParams(historyCalls(calls).at(-1)?.path.split('?')[1] ?? ''));
/** The period the page opens on: this month in the user's calendar (Ethiopian here). */
const thisMonth = () => {
  const { year, month } = toEthiopian(today());
  return pnlPeriodRange({ kind: 'month', calendar: 'ethiopian', year, month });
};

const epi = { id: uuid(1), code: 'S00001', name: 'Ethio Pharma Import' };
const product = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil 500' };
const line = (n: number, overrides: Partial<PurchaseHistoryLine> = {}): PurchaseHistoryLine => ({
  receiptId: uuid(n),
  receiptNumber: `B01-GRN-2026-00000${n}`,
  postedDate: '2026-12-10',
  supplier: epi,
  product,
  unit: { id: uuid(30), nameEn: 'Box', nameAm: 'ሳጥን', factor: 100 },
  batchNo: `B${n}`,
  expiryDate: '2028-12-31',
  paidQty: 10,
  bonusQty: 0,
  unitCost: '450.0000',
  lineTotal: '4500.00',
  baseUnitCost: '4.5000',
  ...overrides,
});

describe('Purchase history', () => {
  it('lists what was bought with the cost of a base unit, filtered by a click on a supplier', async () => {
    const calls = fakeApi(
      signedIn(['costs.view']),
      on(
        'GET',
        '/purchase-history',
        ok({
          lines: [
            line(2, { bonusQty: 10, unitCost: '500.0000', lineTotal: '5000.00', baseUnitCost: '2.5000' }),
            line(1),
          ],
          total: 2,
          paidTotal: '9500.00',
        }),
      ),
    );
    renderApp('/purchase-history');
    const table = await screen.findByRole('table');
    expect(screen.getByText('2 lines, ETB 9,500.00 paid.')).toBeInTheDocument();
    const row = within(table).getByRole('row', { name: /B01-GRN-2026-000002/ });
    expect(within(row).getByText('10 Box')).toBeInTheDocument();
    expect(within(row).getByText('+ 10 free')).toBeInTheDocument();
    expect(within(row).getByText('ETB 2.5000')).toBeInTheDocument();
    // Those who only see costs cannot list suppliers: no supplier list is asked for.
    expect(screen.queryByLabelText('Supplier')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/suppliers'))).toBe(false);

    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'Only purchases from Ethio Pharma Import' }));
    await screen.findByRole('button', { name: 'Clear filters' });
    expect(asked(calls)).toMatchObject({ page: '1', pageSize: '50', supplierId: epi.id, ...thisMonth() });
  });

  it('lets purchasers filter by a supplier found by search, read back from the address (#96)', async () => {
    const supplier = { ...epi, tin: null, licenceNo: null, contactName: null, phone: null, email: null };
    const full = { ...supplier, address: null, paymentTermsDays: 30, notes: null, isActive: true };
    const calls = fakeApi(
      signedIn(['costs.view', 'purchasing.manage']),
      on('GET', `/suppliers/${epi.id}`, ok(full)),
      on('GET', '/suppliers', ok({ suppliers: [full], total: 1 })),
      on('GET', '/purchase-history', ok({ lines: [line(1)], total: 1, paidTotal: '4500.00' })),
    );
    const { router } = renderApp('/purchase-history');
    const user = userEvent.setup();
    await screen.findByRole('table');
    await pick(user, 'Supplier', 'ethio', 'Ethio Pharma Import (S00001)');
    expect(calls.some((c) => c.path === '/suppliers?search=ethio&status=all&pageSize=9')).toBe(true);
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?supplier=${epi.id}`));
    await vi.waitFor(() => expect(asked(calls)).toMatchObject({ supplierId: epi.id, ...thisMonth() }));
    await user.click(screen.getByRole('button', { name: 'Clear Supplier' }));
    await vi.waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it("opens one product's purchases on this fiscal year, and exports every page (#140)", async () => {
    const calls = fakeApi(
      signedIn(['costs.view']),
      on('GET', '/purchase-history', ok({ lines: [line(1)], total: 1, paidTotal: '4500.00' })),
    );
    const files = captureDownloads();
    renderApp(`/purchase-history?product=${product.id}`);
    await screen.findByRole('table');
    const year = ethiopianFiscalYear(today()).year;
    expect(asked(calls)).toMatchObject({
      productId: product.id,
      ...pnlPeriodRange({ kind: 'fiscal_year', year }),
    });
    expect(screen.getByLabelText('Period')).toHaveValue('fiscal_year');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toHaveLength(1));
    expect(await files.text(0)).toContain('B01-GRN-2026-000001');
    expect(asked(calls)).toMatchObject({ productId: product.id, page: '1', pageSize: '200' });
  });

  it('shows the name of a supplier kept in the address', async () => {
    fakeApi(
      signedIn(['costs.view', 'purchasing.manage']),
      on('GET', `/suppliers/${epi.id}`, ok({ ...epi, isActive: true })),
      on('GET', '/purchase-history', ok({ lines: [line(1)], total: 1, paidTotal: '4500.00' })),
    );
    renderApp(`/purchase-history?supplier=${epi.id}`);
    await vi.waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveValue('Ethio Pharma Import (S00001)'),
    );
  });

  it('keeps the counter out', async () => {
    fakeApi(signedIn(['pos.sell']));
    renderApp('/purchase-history');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});

describe('Purchases on the product page', () => {
  const point = (n: number, baseUnitCost: string, changePercent: string | null): CostPoint => ({
    receiptId: uuid(n),
    receiptNumber: `B01-GRN-2026-00000${n}`,
    postedDate: '2026-12-10',
    supplier: { id: epi.id, name: epi.name },
    baseUnitCost,
    changePercent,
  });
  const trend = [point(3, '4.8000', '92.00'), point(2, '2.5000', '-44.44'), point(1, '4.5000', null)];
  const costs: ProductPurchaseCosts = {
    productId: product.id,
    lastCost: trend[0] as CostPoint,
    lowest: '2.5000',
    highest: '4.8000',
    trend,
  };
  const productApi = (permissions: string[]) =>
    fakeApi(
      signedIn(permissions),
      on('GET', `/products/${product.id}`, ok({ ...product, generic: null, isActive: true, category: null })),
      on('GET', `/products/${product.id}/units`, ok([])),
      on('GET', `/products/${product.id}/prices`, ok({ prices: [], markupCapPercent: null })),
      on('GET', `/products/${product.id}/purchase-costs`, ok(costs)),
    );

  it('shows the last cost, its range and trend to those who see costs', async () => {
    productApi(['costs.view']);
    renderApp(`/products/${product.id}`);
    const section = within(await screen.findByRole('region', { name: 'Purchases and cost' }));
    const summary = within(await section.findByLabelText('Cost summary'));
    expect(summary.getAllByRole('definition')[0]).toHaveTextContent('ETB 4.8000 +92.00 %');
    expect(summary.getByText('ETB 2.5000 – ETB 4.8000')).toBeInTheDocument();
    expect(section.getByText('−44.44 %')).toBeInTheDocument();
    expect(section.getByRole('link', { name: 'All purchases of this product' })).toHaveAttribute(
      'href',
      `/purchase-history?product=${product.id}`,
    );
    expect(screen.getByRole('link', { name: 'Purchases' })).toHaveAttribute('href', '#purchases-title');
  });

  it('is not shown, nor linked, to the counter', async () => {
    const calls = productApi([]);
    renderApp(`/products/${product.id}`);
    await screen.findByRole('region', { name: 'Selling prices' });
    expect(screen.queryByRole('region', { name: 'Purchases and cost' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Purchases' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('purchase-costs') || c.path.endsWith('/cost'))).toBe(false);
  });
});
