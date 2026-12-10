import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchLocationEntry, ProductUnit, StockOnHand, StockTransfer } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const shop: BranchLocationEntry = {
  id: uuid(5),
  nameEn: 'Dispensary',
  nameAm: 'መሸጫ',
  kind: 'sellable',
  isDefault: true,
  isActive: true,
};
const store: BranchLocationEntry = {
  ...shop,
  id: uuid(6),
  nameEn: 'Store',
  nameAm: 'መጋዘን',
  kind: 'store',
  isDefault: false,
};
const quarantine: BranchLocationEntry = {
  ...store,
  id: uuid(7),
  nameEn: 'Quarantine',
  nameAm: 'ማቆያ',
  kind: 'quarantine',
};
const locations = on('GET', '/locations', ok([shop, store, quarantine]));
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
const lot = (n: number, location: BranchLocationEntry, quantity: number) => ({
  lotId: uuid(n),
  batchNo: `AM${n}`,
  expiryDate: '2028-03-31',
  expiryPrecision: 'month' as const,
  batchStatus: 'ok' as const,
  location: { id: location.id, nameEn: location.nameEn, nameAm: location.nameAm, kind: location.kind },
  quantity,
  unitCost: null,
  source: 'receipt' as const,
});
const stock: StockOnHand = {
  productId: amoxil.id,
  onHand: 700,
  sellable: 200,
  lots: [lot(40, store, 500), lot(41, shop, 200)],
} as unknown as StockOnHand;
const amoxilStock = on('GET', `/products/${amoxil.id}/stock`, ok(stock));

const transfer: StockTransfer = {
  id: uuid(80),
  number: 'B01-TRF-2026-000001',
  status: 'draft',
  from: { id: store.id, nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' },
  to: { id: shop.id, nameEn: 'Dispensary', nameAm: 'መሸጫ', kind: 'sellable' },
  notes: null,
  createdAt: '2026-12-10T08:00:00.000+03:00',
  createdBy: 'Keeper',
  postedDate: null,
  postedAt: null,
  postedBy: null,
  cancelReason: null,
  cancelledAt: null,
  lines: [
    {
      lineNo: 1,
      lot: { id: uuid(40), batchNo: 'AM40', expiryDate: '2028-03-31', expiryPrecision: 'month', batchStatus: 'ok' },
      product: amoxil,
      unit: { id: uuid(31), nameEn: 'Box', nameAm: null, factor: 100 },
      quantity: 2,
      baseQuantity: 200,
      available: 500,
    },
  ],
};

describe('stock transfers', () => {
  it('lists the transfers, and offers a new one only to those who move stock', async () => {
    fakeApi(
      signedIn(['reports.stock']),
      on('GET', '/stock-transfers', ok({ transfers: [{ ...transfer, lines: 1, postedDate: null }], total: 1 })),
    );
    renderApp('/stock-transfers');
    const row = await screen.findByRole('row', { name: /B01-TRF-2026-000001/ });
    expect(row).toHaveTextContent('Store');
    expect(row).toHaveTextContent('Dispensary');
    expect(row).toHaveTextContent('Draft');
    expect(screen.queryByRole('link', { name: 'New transfer' })).not.toBeInTheDocument();
  });

  it('drafts a transfer: from the store to the shelves, a lot at the source, a box', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      locations,
      amoxilUnits,
      amoxilStock,
      on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })),
      on('POST', '/stock-transfers', { status: 201, body: transfer }),
      on('GET', `/stock-transfers/${transfer.id}`, ok(transfer)),
    );
    renderApp('/stock-transfers/new');
    const user = userEvent.setup();
    expect(await screen.findByLabelText('From')).toHaveValue(store.id);
    expect(screen.getByLabelText('To')).toHaveValue(shop.id);
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    const lotSelect = await screen.findByLabelText('Lot of Amoxil (P000001)');
    // Only the lots at the source are offered.
    expect(
      within(lotSelect)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['…', 'AM40 · 03/2028 · 500 base units']);
    await user.selectOptions(lotSelect, uuid(40));
    const unitSelect = screen.getByLabelText('Unit of Amoxil (P000001)');
    await within(unitSelect).findByRole('option', { name: 'Box (100)' });
    expect(unitSelect).toHaveValue(uuid(30));
    await user.selectOptions(unitSelect, uuid(31));
    const quantity = screen.getByLabelText('Quantity of Amoxil (P000001)');
    await user.clear(quantity);
    await user.type(quantity, '2');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('heading', { name: 'Stock transfer B01-TRF-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/stock-transfers')).toEqual({
      fromLocationId: store.id,
      toLocationId: shop.id,
      notes: '',
      lines: [{ lotId: uuid(40), productUnitId: uuid(31), quantity: 2 }],
    });
  });

  it('refuses the same location at both ends, and warns of a release from quarantine', async () => {
    const calls = fakeApi(signedIn(['inventory.adjust']), locations);
    renderApp('/stock-transfers/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('From'), quarantine.id);
    expect(screen.getByRole('note')).toHaveTextContent(
      'Taking stock out of quarantine needs the right to block and release batches.',
    );
    await user.selectOptions(screen.getByLabelText('From'), shop.id);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Choose a destination other than the source.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('posts a draft, and says which line no longer holds when it cannot', async () => {
    const posted: StockTransfer = {
      ...transfer,
      status: 'posted',
      postedDate: '2026-12-10',
      postedAt: '2026-12-10T10:00:00+03:00',
      postedBy: 'Keeper',
    };
    let refuse = true;
    fakeApi(
      signedIn(['inventory.adjust']),
      // Posting refetches every stock view, this transfer included.
      on('GET', `/stock-transfers/${transfer.id}`, () => ok(refuse ? transfer : posted)),
      on('POST', `/stock-transfers/${transfer.id}/post`, () =>
        refuse
          ? fail(422, 'STOCK_TRANSFER_NOT_VALID', {
              issues: [{ path: ['body', 'lines', 0, 'quantity'], message: 'Only 100', code: 'custom' }],
            })
          : ok(posted),
      ),
    );
    renderApp(`/stock-transfers/${transfer.id}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('row', { name: /AM40/ })).toHaveTextContent('2 Box');
    await user.click(screen.getByRole('button', { name: 'Post the transfer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Line 1: More than the source holds of this lot.');
    refuse = false;
    await user.click(screen.getByRole('button', { name: 'Post the transfer' }));
    expect(await screen.findAllByText('Posted')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Post the transfer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('cancels a draft with a reason', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      on('GET', `/stock-transfers/${transfer.id}`, ok(transfer)),
      on(
        'POST',
        `/stock-transfers/${transfer.id}/cancel`,
        ok({ ...transfer, status: 'cancelled', cancelReason: 'Not needed', cancelledAt: '2026-12-10T10:00:00+03:00' }),
      ),
    );
    renderApp(`/stock-transfers/${transfer.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Cancel draft' }));
    await user.type(screen.getByLabelText('Reason for cancelling'), 'Not needed');
    await user.click(screen.getByRole('button', { name: 'Cancel the draft' }));
    expect(await screen.findByText('Not needed')).toBeInTheDocument();
    expect(body(calls, 'POST', `/stock-transfers/${transfer.id}/cancel`)).toEqual({ reason: 'Not needed' });
  });
});
