import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SlowStock, StockMovements } from '@pms/shared';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const branch = { id: uuid(1), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' };
const shelf = { id: uuid(9), nameEn: 'Shelf', nameAm: 'መደርደሪያ', kind: 'sellable' as const };
const lotB = { id: uuid(5), batchNo: 'B', expiryDate: '2027-04-30', expiryPrecision: 'day' as const };

const history = (overrides: Partial<StockMovements> = {}): StockMovements => ({
  from: '2026-12-01',
  to: '2026-12-31',
  scope: 'branch',
  branch,
  product: { id: uuid(2), internalCode: 'P-0001', brandName: 'Panadol' },
  lot: null,
  location: null,
  costsShown: true,
  opening: 60,
  totalIn: 10,
  totalOut: 33,
  closing: 37,
  truncated: false,
  rows: [
    {
      id: uuid(10),
      businessDate: '2026-12-18',
      at: '2026-12-18T09:00:00.000+03:00',
      movementType: 'sale',
      document: { type: 'SAL', id: uuid(20), number: 'S-0001', party: null },
      branchCode: 'B01',
      location: shelf,
      lot: lotB,
      quantityIn: 0,
      quantityOut: 33,
      balance: 27,
      unitCost: '3.0000',
      value: '-99.0000',
    },
    {
      id: uuid(11),
      businessDate: '2026-12-18',
      at: '2026-12-18T09:05:00.000+03:00',
      movementType: 'void',
      document: { type: 'VOD', id: uuid(20), number: 'V-0001', party: null },
      branchCode: 'B01',
      location: shelf,
      lot: lotB,
      quantityIn: 10,
      quantityOut: 0,
      balance: 37,
      unitCost: '3.0000',
      value: '30.0000',
    },
  ],
  ...overrides,
});

const slow = (overrides: Partial<SlowStock> = {}): SlowStock => ({
  from: '2026-12-01',
  to: '2026-12-18',
  scope: 'branch',
  branch,
  days: 90,
  salesShare: 25,
  costsShown: true,
  rows: [
    {
      product: { id: uuid(3), internalCode: 'P-0003', brandName: 'Dusty' },
      category: { id: uuid(7), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' },
      reasons: ['no_sale', 'low_sales'],
      quantity: 30,
      value: '120.0000',
      lastSaleDate: null,
      daysWithoutSale: 120,
      soldInPeriod: 0,
      daysOfCover: null,
      nearestExpiry: { date: '2027-01-27', precision: 'day' },
    },
    {
      product: { id: uuid(4), internalCode: 'P-0004', brandName: 'Old' },
      category: { id: uuid(7), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' },
      reasons: ['low_sales'],
      quantity: 9,
      value: '45.0000',
      lastSaleDate: '2026-12-18',
      daysWithoutSale: 0,
      soldInPeriod: 1,
      daysOfCover: 162,
      nearestExpiry: { date: '2028-05-01', precision: 'day' },
    },
  ],
  totals: { products: 2, quantity: 39, value: '165.0000' },
  ...overrides,
});

describe('Stock movement history', () => {
  it('asks for a product first', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['reports.stock'] }))));
    renderApp('/stock-movements');
    expect(await screen.findByText('Find a product to see its movements.')).toBeInTheDocument();
  });

  it("lists a product's movements with their documents, balances and costs, and follows one batch", async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.stock', 'costs.view'] }))),
      on('GET', '/stock-movements', ok(history())),
    );
    renderApp(`/stock-movements?productId=${uuid(2)}`);
    const table = await screen.findByRole('table', { name: 'Movements in the period, oldest first' });
    expect(calls.find((c) => c.path.startsWith('/stock-movements'))?.path).toMatch(`productId=${uuid(2)}`);
    expect(within(table).getByRole('link', { name: 'S-0001' })).toHaveAttribute('href', `/sales/${uuid(20)}/receipt`);
    expect(within(table).getByRole('columnheader', { name: 'Unit cost' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Balance at the start60');
    expect(rows[2]).toHaveTextContent('Sold');
    expect(rows[3]).toHaveTextContent('Sale voided');
    expect(rows.at(-1)).toHaveTextContent('Balance at the end103337');

    const user = userEvent.setup();
    await user.click(within(rows[2] as HTMLElement).getByRole('button', { name: 'B' }));
    await screen.findByRole('table', { name: 'Movements in the period, oldest first' });
    expect(calls.filter((c) => c.path.startsWith('/stock-movements')).at(-1)?.path).toMatch(`lotId=${uuid(5)}`);
  });

  it('shows no costs without costs.view', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.stock'] }))),
      on(
        'GET',
        '/stock-movements',
        ok(history({ costsShown: false, rows: history().rows.map((r) => ({ ...r, unitCost: null, value: null })) })),
      ),
    );
    renderApp(`/stock-movements?productId=${uuid(2)}`);
    const table = await screen.findByRole('table', { name: 'Movements in the period, oldest first' });
    expect(within(table).queryByRole('columnheader', { name: 'Unit cost' })).not.toBeInTheDocument();
  });
});

describe('Slow-moving stock', () => {
  it('lists slow stock nearest expiry first with why, value and cover, linked to the movements', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.stock', 'costs.view'] }))),
      on('GET', '/slow-stock', ok(slow())),
    );
    renderApp('/slow-stock');
    const table = await screen.findByRole('table', { name: /Stock held at the close of/ });
    expect(screen.getByText(/less than 25 % of what is held/)).toBeInTheDocument();
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Dusty');
    expect(rows[1]).toHaveTextContent('No sale for a long time, Sells little');
    expect(rows[1]).toHaveTextContent('Never');
    expect(rows[2]).toHaveTextContent('162');
    expect(within(table).getByRole('link', { name: 'Dusty' })).toHaveAttribute(
      'href',
      `/stock-movements?productId=${uuid(3)}`,
    );
    expect(rows.at(-1)).toHaveTextContent('2 products39');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Days without a sale'), '30');
    await screen.findByRole('table', { name: /Stock held at the close of/ });
    expect(calls.filter((c) => c.path.startsWith('/slow-stock')).at(-1)?.path).toMatch(/days=30/);
  });

  it('hides values without costs.view', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['reports.stock'] }))),
      on(
        'GET',
        '/slow-stock',
        ok(
          slow({
            costsShown: false,
            salesShare: null,
            rows: slow().rows.map((r) => ({ ...r, value: null })),
            totals: { products: 2, quantity: 39, value: null },
          }),
        ),
      ),
    );
    renderApp('/slow-stock');
    const table = await screen.findByRole('table', { name: /Stock held at the close of/ });
    expect(within(table).queryByRole('columnheader', { name: 'Value at cost' })).not.toBeInTheDocument();
    expect(screen.getByText('Listed: stock with no sale for 90 days or more.')).toBeInTheDocument();
  });
});
