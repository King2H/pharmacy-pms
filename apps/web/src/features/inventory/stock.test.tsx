import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpeningStock, OpeningStockReport, Product, ProductUnit, StockLot, StockOnHand } from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { menuLink } from '../../tests/menu.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Amoxil',
  generic: null,
  strengthValue: null,
  strengthUnit: null,
  strengthText: null,
  dosageForm: null,
  route: null,
  category: { id: uuid(1), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' },
  therapeuticClass: null,
  manufacturer: null,
  country: null,
  storageCondition: null,
  productClass: 'rx',
  controlledSchedule: null,
  taxCategory: 'standard',
  efdaRegNo: null,
  isActive: true,
} satisfies Product;
const unit = (n: number, nameEn: string, factor: number): ProductUnit => ({
  id: uuid(n),
  nameEn,
  nameAm: null,
  factor,
  isSellable: true,
  isPurchasable: true,
  isActive: true,
  barcodes: [],
});
const base = `/products/${product.id}`;
const sellable = { id: uuid(40), nameEn: 'Dispensary', nameAm: 'መሸጫ', kind: 'sellable' as const };
const lot = (n: number, changes: Partial<StockLot>): StockLot => ({
  lotId: uuid(n),
  batchNo: `B${n}`,
  expiryDate: '2030-12-31',
  expiryPrecision: 'month',
  batchStatus: 'ok',
  location: sellable,
  quantity: 125,
  unitCost: '4.5000',
  source: 'opening',
  receivedAt: '2026-12-10T09:00:00+03:00',
  ...changes,
});

const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

function productApi(permissions: string[], stock: StockOnHand) {
  fakeApi(
    signedIn(permissions),
    on('GET', base, ok(product)),
    on('GET', `${base}/units`, ok([unit(31, 'Box', 100), unit(32, 'Strip', 10), unit(30, 'Capsule', 1)])),
    on('GET', `${base}/prices`, ok({ prices: [], markupCapPercent: null })),
    on('GET', `${base}/stock-level`, ok({ branchId: uuid(99), level: null })),
    on('GET', `${base}/stock`, ok(stock)),
  );
}

describe('Stock on hand', () => {
  it('shows packs and loose units, lot by lot, and why a lot cannot be sold', async () => {
    productApi(['costs.view'], {
      productId: product.id,
      onHand: 260,
      sellable: 125,
      lots: [
        lot(1, { expiryDate: '2020-01-31', quantity: 10, location: { ...sellable, kind: 'quarantine' } }),
        lot(2, { expiryDate: '2027-03-15', expiryPrecision: 'day' }),
        lot(3, { batchStatus: 'recalled' }),
      ],
    });
    renderApp(base);
    const section = within(await screen.findByRole('region', { name: 'Stock on hand at Bole' }));
    expect(await section.findByText('2 Box + 6 Strip')).toBeInTheDocument();
    expect(section.getByText('1 Box + 2 Strip + 5 Capsule', { selector: 'dl dd' })).toBeInTheDocument();
    const rows = section.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('B101/2020Dispensary1 StripETB 4.5000Expired');
    expect(rows[2]).toHaveTextContent('B22027-03-15Dispensary1 Box + 2 Strip + 5 CapsuleETB 4.5000Sellable');
    expect(rows[3]).toHaveTextContent('Recalled');
    expect(screen.getByRole('link', { name: 'Stock on hand' })).toHaveAttribute('href', '#stock-title');
  });

  it('leaves costs out for those who may not see them, and says when there is no stock', async () => {
    productApi([], { productId: product.id, onHand: 0, sellable: 0, lots: [] });
    renderApp(base);
    const section = within(await screen.findByRole('region', { name: 'Stock on hand at Bole' }));
    expect(await section.findByText('No stock at this branch.')).toBeInTheDocument();
    expect(section.getAllByText('0 Capsule')).toHaveLength(2);
  });

  it('hides the cost column when the lots come without costs', async () => {
    productApi([], { productId: product.id, onHand: 125, sellable: 125, lots: [lot(2, { unitCost: null })] });
    renderApp(base);
    const section = within(await screen.findByRole('region', { name: 'Stock on hand at Bole' }));
    await section.findByText('B2');
    expect(section.queryByRole('columnheader', { name: 'Cost per base unit' })).not.toBeInTheDocument();
  });
});

describe('Opening stock', () => {
  const posted: OpeningStock = {
    id: uuid(50),
    number: 'B01-OPN-2026-000001',
    businessDate: '2026-12-10',
    fileName: 'count.csv',
    notes: null,
    lines: 2,
    postedAt: '2026-12-10T09:00:00+03:00',
  };
  const report: OpeningStockReport = {
    rows: 2,
    rowsWithErrors: 0,
    rowsWithWarnings: 1,
    issues: [{ row: 3, column: 'expiry', severity: 'warning', code: 'expires_soon', value: '01/2027', message: '' }],
    moreIssues: 0,
  };
  const CSV =
    'Product code,Unit,Quantity,Batch no,Expiry,Unit cost\nP000001,Box,3,AM1,12/2030,450\nP000001,,5,AM2,01/2027,4.5\n';
  const rows = [
    {
      row: 2,
      product_code: 'P000001',
      unit: 'Box',
      quantity: '3',
      batch_no: 'AM1',
      expiry: '12/2030',
      unit_cost: '450',
    },
    { row: 3, product_code: 'P000001', quantity: '5', batch_no: 'AM2', expiry: '01/2027', unit_cost: '4.5' },
  ];

  it('lists the documents and posts a checked count only once it is confirmed', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      on('GET', '/opening-stock', ok([])),
      on('POST', '/imports/opening-stock/check', ok(report)),
      on('POST', '/imports/opening-stock', { status: 201, body: posted }),
    );
    const { router } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await menuLink(user, 'Inventory', 'Opening stock'));
    expect(await screen.findByText('No opening stock has been loaded at this branch.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Load opening stock' }));
    expect(router.state.location.pathname).toBe('/opening-stock/import');
    await user.upload(screen.getByLabelText('File (.csv or .xlsx)'), new File([CSV], 'count.csv'));
    expect(await screen.findByText('2 rows checked: 0 with errors, 1 with warnings.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/imports/opening-stock/check')).toEqual({ fileName: 'count.csv', rows });
    expect(within(screen.getByRole('table')).getAllByRole('row')[1]).toHaveTextContent(
      '3expiryWarning: Expires soon (01/2027)',
    );
    expect(screen.getByText('Posting brings 2 rows into stock at once and cannot be undone.')).toBeInTheDocument();
    const postButton = screen.getByRole('button', { name: 'Post 2 rows' });
    expect(postButton).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'I have checked the count, quantities and costs' }));
    await user.click(postButton);
    expect(await screen.findByText('Opening stock B01-OPN-2026-000001 was posted with 2 lines.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/imports/opening-stock')).toEqual({ fileName: 'count.csv', rows });
  });

  it('shows the posted documents to stock reports, without the load button', async () => {
    fakeApi(signedIn(['reports.stock']), on('GET', '/opening-stock', ok([posted])));
    renderApp('/opening-stock');
    expect(await screen.findByText('B01-OPN-2026-000001')).toBeInTheDocument();
    expect(screen.getByText('count.csv')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Load opening stock' })).not.toBeInTheDocument();
  });

  it('names an opening stock error in its own words', async () => {
    fakeApi(
      signedIn(['inventory.adjust']),
      on(
        'POST',
        '/imports/opening-stock/check',
        ok({
          ...report,
          rowsWithErrors: 1,
          issues: [
            { row: 2, column: 'expiry', severity: 'error', code: 'expired_sellable', value: '01/2020', message: '' },
          ],
        }),
      ),
    );
    renderApp('/opening-stock/import');
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('File (.csv or .xlsx)'), new File([CSV], 'count.csv'));
    expect(
      await screen.findByText('Expired (01/2020): load it at the quarantine location, or leave it out', {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Post/ })).not.toBeInTheDocument();
  });
});
