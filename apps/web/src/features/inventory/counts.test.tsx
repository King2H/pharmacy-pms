import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchLocationEntry, ProductUnit, StockCount, StockCountLine } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const store: BranchLocationEntry = {
  id: uuid(6),
  nameEn: 'Store',
  nameAm: 'መጋዘን',
  kind: 'store',
  isDefault: false,
  isActive: true,
};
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
const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const amoxilUnits = on('GET', `/products/${amoxil.id}/units`, ok([unit(31, 'Box', 100), unit(30, 'Capsule', 1)]));

const count: StockCount = {
  id: uuid(90),
  number: 'B01-CNT-2026-000001',
  status: 'open',
  kind: 'cycle',
  location: { id: store.id, nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' },
  category: null,
  products: 0,
  lines: 1,
  counted: 0,
  createdBy: 'Keeper',
  createdAt: '2026-12-10T08:00:00.000+03:00',
  postedDate: null,
  note: null,
  chosenProducts: [],
  submitted: null,
  reopenReason: null,
  posted: null,
  cancelled: null,
  cancelReason: null,
  counters: [],
  review: null,
  controlled: { lines: 0, variances: null, signOff: null },
};
const line: StockCountLine = {
  id: uuid(91),
  lot: { id: uuid(40), batchNo: 'AM40', expiryDate: '2028-03-31', expiryPrecision: 'month', batchStatus: 'ok' },
  product: amoxil,
  location: { id: store.id, nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' },
  countedQty: null,
  countedBy: null,
  countedAt: null,
  expectedQty: null,
  variance: null,
  unitCost: null,
  varianceValue: null,
};

describe('stock counts', () => {
  it('lists the counts and offers a new one only to those who count', async () => {
    fakeApi(signedIn(['reports.stock']), on('GET', '/stock-counts', ok({ counts: [count], total: 1 })));
    renderApp('/stock-counts');
    const row = await screen.findByRole('row', { name: /B01-CNT-2026-000001/ });
    expect(row).toHaveTextContent('Counting');
    expect(row).toHaveTextContent('Cycle count');
    expect(row).toHaveTextContent('Store · All products');
    expect(row).toHaveTextContent('0 of 1 lots');
    expect(screen.queryByRole('link', { name: 'New count' })).not.toBeInTheDocument();
  });

  it('starts a count of chosen products at a location', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      on('GET', '/locations', ok([store])),
      on('GET', '/reference/categories', ok([])),
      on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })),
      amoxilUnits,
      on('POST', '/stock-counts', { status: 201, body: count }),
      on('GET', `/stock-counts/${count.id}`, ok(count)),
      on('GET', `/stock-counts/${count.id}/lines`, ok({ lines: [line], total: 1 })),
    );
    renderApp('/stock-counts/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Location'), store.id);
    await user.click(screen.getByLabelText('Chosen products'));
    await user.click(screen.getByRole('button', { name: 'Start the count' }));
    expect(screen.getByText('Search for the products to count.')).toHaveClass('text-danger');
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    expect(await screen.findByRole('list', { name: 'Products to count' })).toHaveTextContent('Amoxil (P000001)');
    await user.type(screen.getByLabelText('Note'), 'Shelf A');
    await user.click(screen.getByRole('button', { name: 'Start the count' }));
    expect(await screen.findByRole('heading', { name: 'Stock count B01-CNT-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/stock-counts')).toEqual({
      locationId: store.id,
      categoryId: null,
      productIds: [amoxil.id],
      note: 'Shelf A',
    });
  });

  it('starts a count of a category found by search (#96)', async () => {
    const medicine = { id: uuid(2), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት', isActive: true };
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      on('GET', '/locations', ok([store])),
      on('GET', '/reference/categories', ok([medicine])),
      on('POST', '/stock-counts', { status: 201, body: count }),
      on('GET', `/stock-counts/${count.id}`, ok(count)),
      on('GET', `/stock-counts/${count.id}/lines`, ok({ lines: [line], total: 1 })),
    );
    renderApp('/stock-counts/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Location'), store.id);
    await user.click(screen.getByLabelText('A category'));
    await user.click(screen.getByRole('button', { name: 'Start the count' }));
    expect(screen.getByRole('combobox', { name: 'Category' })).toBeInvalid();
    await pick(user, 'Category', 'medic', /^Medicine/);
    // A new count takes an active category.
    expect(calls.some((call) => call.path === '/reference/categories?search=medic&status=active&limit=9')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Start the count' }));
    expect(await screen.findByRole('heading', { name: 'Stock count B01-CNT-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/stock-counts')).toMatchObject({ categoryId: medicine.id, productIds: [] });
  });

  it('counts blind in any unit, saves the counts, and finishes counting', async () => {
    let current = count;
    let lines = [line];
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      amoxilUnits,
      on('GET', `/stock-counts/${count.id}`, () => ok(current)),
      on('GET', `/stock-counts/${count.id}/lines`, () => ok({ lines, total: lines.length })),
      on('PUT', `/stock-counts/${count.id}/lines`, () => {
        current = { ...current, counted: 1, counters: ['Keeper'] };
        lines = [{ ...line, countedQty: 498, countedBy: 'Keeper', countedAt: '2026-12-10T09:00:00Z' }];
        return ok(current);
      }),
      on('POST', `/stock-counts/${count.id}/submit`, () => {
        current = { ...current, status: 'submitted', submitted: { name: 'Keeper', at: '2026-12-10T10:00:00Z' } };
        return ok(current);
      }),
    );
    renderApp(`/stock-counts/${count.id}`);
    const user = userEvent.setup();
    const row = await screen.findByRole('row', { name: /AM40/ });
    expect(row).toHaveTextContent('Not counted');
    // Blind: no ledger column while counting.
    expect(screen.queryByRole('columnheader', { name: 'Ledger' })).not.toBeInTheDocument();
    const unitSelect = within(row).getByLabelText('Unit for Amoxil AM40');
    await within(unitSelect).findByRole('option', { name: 'Box (100)' });
    expect(unitSelect).toHaveValue(uuid(30)); // the base unit first
    await user.type(within(row).getByLabelText('Count of Amoxil AM40'), '4.5');
    expect(screen.getByText('Counts are whole numbers, 0 or more.')).toBeInTheDocument();
    await user.clear(within(row).getByLabelText('Count of Amoxil AM40'));
    await user.type(within(row).getByLabelText('Count of Amoxil AM40'), '498');
    await user.click(screen.getByRole('button', { name: 'Save 1 count' }));
    expect(await screen.findByRole('row', { name: /498 \(Keeper\)/ })).toBeInTheDocument();
    expect(body(calls, 'PUT', `/stock-counts/${count.id}/lines`)).toEqual({
      lines: [{ lotId: uuid(40), locationId: store.id, productUnitId: uuid(30), quantity: 498 }],
    });
    await user.click(screen.getByRole('button', { name: 'Finish counting' }));
    expect(await screen.findByText('To review')).toBeInTheDocument();
    // A counter cannot post or send back.
    expect(screen.queryByRole('button', { name: 'Post the count' })).not.toBeInTheDocument();
  });

  it('shows a reviewer the differences, and says when the reviewer counted it themselves', async () => {
    const submitted: StockCount = {
      ...count,
      status: 'submitted',
      counted: 1,
      counters: ['Keeper'],
      submitted: { name: 'Keeper', at: '2026-12-10T10:00:00Z' },
      review: { variances: 1, unitsIn: 0, unitsOut: 2, valueIn: '0.0000', valueOut: '5.0000' },
    };
    const reviewed: StockCountLine = {
      ...line,
      countedQty: 498,
      countedBy: 'Keeper',
      countedAt: '2026-12-10T09:00:00Z',
      expectedQty: 500,
      variance: -2,
      unitCost: '2.5000',
      varianceValue: '-5.0000',
    };
    fakeApi(
      signedIn(['inventory.adjust_approve', 'costs.view']),
      on('GET', `/stock-counts/${count.id}`, ok(submitted)),
      on('GET', `/stock-counts/${count.id}/lines`, ok({ lines: [reviewed], total: 1 })),
      on('POST', `/stock-counts/${count.id}/post`, fail(403, 'STOCK_COUNT_REVIEWER')),
    );
    renderApp(`/stock-counts/${count.id}`);
    const user = userEvent.setup();
    const row = await screen.findByRole('row', { name: /AM40/ });
    expect(row).toHaveTextContent('500');
    expect(row).toHaveTextContent('-2');
    expect(screen.getByText('Base units missing').nextSibling).toHaveTextContent('2');
    expect(screen.queryByLabelText('Count of Amoxil AM40')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Post the count' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You started or counted this count: someone else must post it.',
    );
    await user.click(screen.getByRole('button', { name: 'Send back for a recount' }));
    expect(screen.getByLabelText('What should be counted again, and why')).toBeInTheDocument();
  });

  it('has a pharmacist sign off its controlled medicines, explaining a difference, before it is posted (#114)', async () => {
    const submitted: StockCount = {
      ...count,
      status: 'submitted',
      counted: 1,
      counters: ['Keeper'],
      submitted: { name: 'Keeper', at: '2026-12-10T10:00:00Z' },
      review: null,
      controlled: { lines: 1, variances: 1, signOff: null },
    };
    const signed: StockCount = {
      ...submitted,
      controlled: { lines: 1, variances: 1, signOff: { by: 'Pharmacist', at: '2026-12-10T11:00:00Z', note: 'Broken' } },
    };
    let current = submitted;
    const calls = fakeApi(
      signedIn(['rx.controlled']),
      on('POST', `/stock-counts/${count.id}/controlled-sign-off`, () => ok((current = signed))),
      on('GET', `/stock-counts/${count.id}`, () => ok(current)),
      on('GET', `/stock-counts/${count.id}/lines`, ok({ lines: [line], total: 1 })),
    );
    renderApp(`/stock-counts/${count.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'Controlled medicines' });
    expect(within(panel).getByText('Differing from the ledger').nextSibling).toHaveTextContent('1');
    expect(within(panel).getByText('Not yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Post the count' })).not.toBeInTheDocument();
    const sign = within(panel).getByRole('button', { name: 'Sign off controlled medicines' });
    expect(sign).toBeDisabled();
    await user.type(within(panel).getByLabelText('Why a controlled medicine differs from the ledger'), ' Broken ');
    await user.click(sign);
    await waitFor(() =>
      expect(within(panel).getByText('Signed off').nextSibling).toHaveTextContent(/by Pharmacist,.*Broken/),
    );
    expect(within(panel).queryByRole('button', { name: 'Sign off controlled medicines' })).not.toBeInTheDocument();
    expect(body(calls, 'POST', `/stock-counts/${count.id}/controlled-sign-off`)).toEqual({ note: 'Broken' });

    await user.click(screen.getByLabelText('Only controlled medicines'));
    await user.click(screen.getByRole('button', { name: 'Find' }));
    expect(calls.some((call) => call.path.includes('/lines?') && call.path.includes('controlled=true'))).toBe(true);
  });

  it('tells a reviewer that the controlled medicines are not signed off yet', async () => {
    const submitted: StockCount = {
      ...count,
      status: 'submitted',
      submitted: { name: 'Keeper', at: '2026-12-10T10:00:00Z' },
      review: { variances: 0, unitsIn: 0, unitsOut: 0, valueIn: null, valueOut: null },
      controlled: { lines: 2, variances: 0, signOff: null },
    };
    fakeApi(
      signedIn(['inventory.adjust_approve']),
      on('GET', `/stock-counts/${count.id}`, ok(submitted)),
      on('GET', `/stock-counts/${count.id}/lines`, ok({ lines: [line], total: 1 })),
      on('POST', `/stock-counts/${count.id}/post`, fail(409, 'CONTROLLED_SIGN_OFF_REQUIRED', { lines: 2 })),
    );
    renderApp(`/stock-counts/${count.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Post the count' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A pharmacist must sign off the controlled medicines of this count before it is posted.',
    );
    expect(screen.queryByRole('button', { name: 'Sign off controlled medicines' })).not.toBeInTheDocument();
  });
});
