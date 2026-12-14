import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchLocationEntry, ProductUnit, Role, StockAdjustment, StockOnHand } from '@pms/shared';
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

const adjustment: StockAdjustment = {
  id: uuid(90),
  number: 'B01-ADJ-2026-000001',
  reason: 'breakage',
  note: 'Dropped a carton',
  businessDate: '2026-12-10',
  value: '500.0000',
  createdBy: 'Keeper',
  createdAt: '2026-12-10T08:00:00.000+03:00',
  approvedBy: null,
  approvalReason: null,
  lines: [
    {
      lineNo: 1,
      lot: {
        id: uuid(40),
        batchNo: 'AM40',
        expiryDate: '2028-03-31',
        expiryPrecision: 'month',
        batchStatus: 'ok',
        source: 'receipt',
      },
      product: amoxil,
      location: { id: store.id, nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' },
      unit: { id: uuid(31), nameEn: 'Box', nameAm: null, factor: 100 },
      quantity: -2,
      baseQuantity: -200,
      unitCost: '2.5000',
      value: '-500.0000',
    },
  ],
};
const shown = on('GET', `/stock-adjustments/${adjustment.id}`, ok(adjustment));
const products = on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null }));

async function addAmoxil(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
  return screen.findByLabelText('Lot of Amoxil (P000001)');
}

describe('stock adjustments', () => {
  it('lists the adjustments, values only when sent, and offers a new one only to those who adjust', async () => {
    fakeApi(
      signedIn(['reports.stock']),
      on(
        'GET',
        '/stock-adjustments',
        ok({ adjustments: [{ ...adjustment, lines: 1, value: null, approvedBy: 'Owner' }], total: 1 }),
      ),
    );
    renderApp('/stock-adjustments');
    const row = await screen.findByRole('row', { name: /B01-ADJ-2026-000001/ });
    expect(row).toHaveTextContent('Broken');
    expect(row).toHaveTextContent('—');
    expect(row).toHaveTextContent('Owner');
    expect(screen.queryByRole('link', { name: 'New adjustment' })).not.toBeInTheDocument();
  });

  it('takes broken stock out of a lot at its location, as a negative quantity', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust', 'costs.view']),
      locations,
      amoxilUnits,
      amoxilStock,
      products,
      on('POST', '/stock-adjustments', { status: 201, body: adjustment }),
      shown,
    );
    renderApp('/stock-adjustments/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Reason'), 'breakage');
    expect(screen.getByText('Takes stock out: broken and thrown away.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Note'), 'Dropped a carton');
    const lotSelect = await addAmoxil(user);
    // Every lot the branch holds, wherever it is; no new batch for a breakage.
    expect(
      within(lotSelect)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['…', 'AM40 · 03/2028 · Store · 500 here', 'AM41 · 03/2028 · Dispensary · 200 here']);
    await user.selectOptions(lotSelect, `${uuid(40)}|${store.id}`);
    const unitSelect = screen.getByLabelText('Unit of Amoxil (P000001)');
    await within(unitSelect).findByRole('option', { name: 'Box (100)' });
    await user.selectOptions(unitSelect, uuid(31));
    const quantity = screen.getByLabelText('Quantity of Amoxil (P000001)');
    await user.clear(quantity);
    await user.type(quantity, '2');
    await user.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    expect(await screen.findByRole('heading', { name: 'Stock adjustment B01-ADJ-2026-000001' })).toBeInTheDocument();
    expect(screen.getByText('Within the limit; no approval needed')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /AM40/ })).toHaveTextContent('-2 Box');
    expect(body(calls, 'POST', '/stock-adjustments')).toEqual({
      reason: 'breakage',
      note: 'Dropped a carton',
      lines: [{ lotId: uuid(40), locationId: store.id, productUnitId: uuid(31), quantity: -2 }],
    });
  });

  it('asks for an approver above the limit, and sends the approval with the adjustment', async () => {
    let sent = 0;
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      locations,
      amoxilUnits,
      amoxilStock,
      products,
      on('POST', '/stock-adjustments', () => {
        sent += 1;
        if (sent === 1) return fail(403, 'APPROVAL_REQUIRED', { permission: 'inventory.adjust_approve' });
        if (sent === 2) return fail(403, 'APPROVAL_FAILED', { reason: 'same_user' });
        return { status: 201, body: { ...adjustment, approvedBy: 'Owner', approvalReason: 'Seen it' } };
      }),
      shown,
    );
    renderApp('/stock-adjustments/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Reason'), 'loss');
    await user.type(screen.getByLabelText('Note'), 'Missing after the count');
    await user.selectOptions(await addAmoxil(user), `${uuid(41)}|${shop.id}`);
    await user.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This is above your limit: someone allowed to approve it must approve it below.',
    );
    expect(screen.queryByLabelText("Approver's username")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Approver's username"), 'keeper');
    await user.type(screen.getByLabelText("Approver's PIN"), '4821');
    await user.type(screen.getByLabelText('Why it is approved'), 'Seen it');
    await user.click(screen.getByRole('button', { name: 'Post with this approval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else must approve it.');
    await user.clear(screen.getByLabelText("Approver's username"));
    await user.type(screen.getByLabelText("Approver's username"), 'owner');
    await user.click(screen.getByRole('button', { name: 'Post with this approval' }));
    expect(await screen.findByRole('heading', { name: 'Stock adjustment B01-ADJ-2026-000001' })).toBeInTheDocument();
    const posts = calls.filter((call) => call.method === 'POST' && call.path === '/stock-adjustments');
    expect(posts[0]?.body).not.toHaveProperty('approval');
    expect(posts[2]?.body).toMatchObject({
      reason: 'loss',
      lines: [{ lotId: uuid(41), locationId: shop.id, productUnitId: uuid(30), quantity: -1 }],
      approval: { username: 'owner', pin: '4821', reason: 'Seen it' },
    });
  });

  it('adds found stock of a batch not held here as a new lot, where it is put', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      locations,
      amoxilUnits,
      amoxilStock,
      products,
      on('POST', '/stock-adjustments', { status: 201, body: adjustment }),
      shown,
    );
    renderApp('/stock-adjustments/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Reason'), 'found');
    await user.type(screen.getByLabelText('Note'), 'Behind the shelf');
    await user.selectOptions(await addAmoxil(user), 'new');
    await user.type(screen.getByLabelText('Batch number of Amoxil (P000001)'), 'N9');
    await user.type(screen.getByLabelText('Expiry of Amoxil (P000001)'), '06/2031');
    await user.selectOptions(screen.getByLabelText('Location of Amoxil (P000001)'), shop.id);
    const quantity = screen.getByLabelText('Quantity of Amoxil (P000001)');
    await user.clear(quantity);
    await user.type(quantity, '7');
    await user.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    await screen.findByRole('heading', { name: 'Stock adjustment B01-ADJ-2026-000001' });
    expect(body(calls, 'POST', '/stock-adjustments')).toEqual({
      reason: 'found',
      note: 'Behind the shelf',
      lines: [{ batchNo: 'N9', expiry: '06/2031', locationId: shop.id, productUnitId: uuid(30), quantity: 7 }],
    });
  });

  it('lets a correction go either way, and needs a note and a line', async () => {
    const calls = fakeApi(
      signedIn(['inventory.adjust']),
      locations,
      amoxilUnits,
      amoxilStock,
      products,
      on('POST', '/stock-adjustments', { status: 201, body: adjustment }),
      shown,
    );
    renderApp('/stock-adjustments/new');
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Reason'), 'correction');
    await user.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    expect(await screen.findByText('Say what happened (at least 3 characters).')).toBeInTheDocument();
    expect(screen.getByText('Add at least one line.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Note'), 'Typed 10 for 1');
    await user.selectOptions(await addAmoxil(user), `${uuid(40)}|${store.id}`);
    await user.selectOptions(screen.getByLabelText('In or out for Amoxil (P000001)'), 'in');
    await user.click(screen.getByRole('button', { name: 'Post the adjustment' }));
    await screen.findByRole('heading', { name: 'Stock adjustment B01-ADJ-2026-000001' });
    expect(body(calls, 'POST', '/stock-adjustments')).toMatchObject({ lines: [{ quantity: 1 }] });
  });
});

describe('role adjustment limits', () => {
  const role: Role = {
    id: uuid(70),
    code: 'pharmacist',
    nameEn: 'Pharmacist',
    nameAm: 'ፋርማሲስት',
    isActive: true,
    permissions: ['inventory.adjust'],
    adjustmentLimit: '1000.00',
    discountLimitPercent: '10.00',
  };

  it('sets a limit, or none', async () => {
    let current = role;
    const calls = fakeApi(
      signedIn(['roles.manage']),
      on('GET', '/roles', () => ok([current])),
      on('PATCH', `/roles/${role.id}`, (call) => {
        const limit = (call.body as { adjustmentLimit: string | null }).adjustmentLimit;
        current = { ...role, adjustmentLimit: limit === null ? null : `${limit}.00` };
        return ok(current);
      }),
    );
    renderApp('/roles');
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Adjustment limit of Pharmacist');
    expect(input).toHaveValue('1000.00');
    await user.clear(input);
    await user.type(input, '-5');
    expect(screen.getByText('An amount such as 1000 or 1000.50.')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '2500{Enter}');
    expect(await screen.findByLabelText('Adjustment limit of Pharmacist')).toHaveValue('2500.00');
    await user.clear(screen.getByLabelText('Adjustment limit of Pharmacist'));
    await user.type(screen.getByLabelText('Adjustment limit of Pharmacist'), '{Enter}');
    await vi.waitFor(() => expect(screen.getByLabelText('Adjustment limit of Pharmacist')).toHaveValue(''));
    expect(calls.filter((call) => call.method === 'PATCH').map((call) => call.body)).toEqual([
      { adjustmentLimit: '2500' },
      { adjustmentLimit: null },
    ]);
  });

  it('sets a discount limit in percent, at most 100', async () => {
    let current = role;
    const calls = fakeApi(
      signedIn(['roles.manage']),
      on('GET', '/roles', () => ok([current])),
      on('PATCH', `/roles/${role.id}`, () => {
        current = { ...role, discountLimitPercent: '12.50' };
        return ok(current);
      }),
    );
    renderApp('/roles');
    const user = userEvent.setup();
    const input = await screen.findByLabelText('Discount limit of Pharmacist');
    expect(input).toHaveValue('10.00');
    await user.clear(input);
    await user.type(input, '101{Enter}');
    expect(screen.getByText('A percentage from 0 to 100, such as 5 or 12.5.')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '12.5{Enter}');
    await vi.waitFor(() => expect(screen.getByLabelText('Discount limit of Pharmacist')).toHaveValue('12.50'));
    expect(calls.filter((call) => call.method === 'PATCH').map((call) => call.body)).toEqual([
      { discountLimitPercent: '12.5' },
    ]);
  });
});
