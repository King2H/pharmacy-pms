import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StockValuationResponse, ValuationRow } from '@pms/shared';
import { unzipSync } from 'fflate';
import { vi } from 'vitest';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));

const store = { id: uuid(6), nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' as const };
const medicine = { id: uuid(2), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' };
const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const locations = on('GET', '/locations', ok([{ ...store, isDefault: false, isActive: true }]));
const categories = on(
  'GET',
  '/reference/categories',
  ok([{ ...medicine, isActive: true, sortOrder: 1, kind: 'categories' }]),
);

const byProduct: StockValuationResponse = {
  asOf: '2026-12-10',
  groupBy: 'product',
  rows: [{ product: amoxil, category: medicine, location: null, lot: null, lots: 2, quantity: 90, value: '237.5000' }],
  total: { lots: 2, quantity: 90, value: '237.5000' },
};
const lotRow: ValuationRow = {
  product: amoxil,
  category: medicine,
  location: store,
  lot: {
    id: uuid(40),
    batchId: uuid(140),
    batchNo: 'AM40',
    expiryDate: '2027-10-31',
    expiryPrecision: 'month',
    source: 'receipt',
    unitCost: '2.5000',
  },
  lots: 1,
  quantity: 70,
  value: '175.0000',
};
const byLot: StockValuationResponse = {
  asOf: '2026-12-01',
  groupBy: 'lot',
  rows: [lotRow],
  total: { lots: 1, quantity: 70, value: '175.0000' },
};

describe('stock valuation', () => {
  it('values the stock by product now, with its total', async () => {
    const calls = fakeApi(
      signedIn(['costs.view']),
      locations,
      categories,
      on('GET', '/stock-valuation', ok(byProduct)),
    );
    renderApp('/stock-valuation');
    const table = await screen.findByRole('table', { name: 'Stock valuation' });
    expect(within(table).getByRole('row', { name: /Amoxil \(P000001\)/ })).toHaveTextContent('Medicine290');
    expect(within(table).getByRole('row', { name: /Total/ })).toHaveTextContent('ETB 237.50');
    expect(screen.getByRole('status')).toHaveTextContent('2 lots · 90 base units');
    expect(calls.find((call) => call.path.startsWith('/stock-valuation'))?.path).toBe(
      '/stock-valuation?groupBy=product',
    );
  });

  it('values lots at the close of a past day from the address, and exports them with figures as numbers', async () => {
    const calls = fakeApi(signedIn(['costs.view']), locations, categories, on('GET', '/stock-valuation', ok(byLot)));
    const saved: Blob[] = [];
    URL.createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return 'blob:valuation';
    };
    URL.revokeObjectURL = () => undefined;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderApp(`/stock-valuation?groupBy=lot&asOf=2026-12-01&locationId=${store.id}`);
    const row = await screen.findByRole('row', { name: /AM40/ });
    expect(row).toHaveTextContent('Store');
    expect(row).toHaveTextContent('ETB 2.5000');
    expect(row).toHaveTextContent('ETB 175.00');
    expect(screen.getByLabelText('Show by')).toHaveValue('lot');
    expect(screen.getByLabelText('Location')).toHaveValue(store.id);
    expect(calls.some((call) => call.path.includes('asOf=2026-12-01') && call.path.includes('groupBy=lot'))).toBe(true);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export to Excel' }));
    expect(click).toHaveBeenCalled();
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('stock-valuation-2026-12-01-lot.xlsx');
    const files = unzipSync(new Uint8Array(await (saved[0] as Blob).arrayBuffer()));
    const sheet = new TextDecoder().decode(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<v>175.0000</v>');
    expect(sheet).toContain('<v>2.5000</v>');
    expect(sheet).toContain('Total');
    click.mockRestore();
  });

  it('changes the grouping in the address, and says when there was no stock', async () => {
    const calls = fakeApi(
      signedIn(['costs.view']),
      locations,
      categories,
      on('GET', '/stock-valuation', (call) =>
        ok(
          call.path.includes('groupBy=category')
            ? { ...byProduct, groupBy: 'category', rows: [], total: { lots: 0, quantity: 0, value: '0.0000' } }
            : byProduct,
        ),
      ),
    );
    renderApp('/stock-valuation');
    await screen.findByRole('table', { name: 'Stock valuation' });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Show by'), 'category');
    expect(await screen.findByText('No stock on that day.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export to Excel' })).toBeDisabled();
    expect(calls.some((call) => call.path === '/stock-valuation?groupBy=category')).toBe(true);
  });

  it('filters by a category found by search, kept in the address with its name read back (#96)', async () => {
    const supply = { id: uuid(3), code: 'medical_supply', nameEn: 'Medical supply', nameAm: 'የሕክምና ቁሳቁስ' };
    const calls = fakeApi(
      signedIn(['costs.view']),
      locations,
      on('GET', `/reference/categories/${medicine.id}`, ok({ ...medicine, isActive: true })),
      on('GET', '/reference/categories', ok([{ ...supply, isActive: false }])),
      on('GET', '/stock-valuation', ok(byProduct)),
    );
    const { router } = renderApp(`/stock-valuation?categoryId=${medicine.id}`);
    await vi.waitFor(() => expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('Medicine'));
    const user = userEvent.setup();
    // Old stock may sit in a category deactivated since: a filter offers every category.
    await pick(user, 'Category', 'supply', /^Medical supply/);
    expect(calls.some((call) => call.path === '/reference/categories?search=supply&status=all&limit=9')).toBe(true);
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?categoryId=${supply.id}`));
    await user.click(screen.getByRole('button', { name: 'Clear Category' }));
    await vi.waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('stays closed to those who do not see costs', async () => {
    fakeApi(signedIn(['reports.stock']), on('GET', '/alerts', ok({ alerts: [], open: 0 })));
    renderApp('/stock-valuation');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
  });
});
