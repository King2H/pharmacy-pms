import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProductUnit, PurchaseOrder, ReorderSuggestion } from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { menuLink } from '../../tests/menu.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const supplier = {
  id: uuid(1),
  code: 'S00001',
  name: 'Ethio Pharma Import',
  tin: '0012345678',
  licenceNo: null,
  contactName: null,
  phone: '+251 911 234567',
  email: null,
  address: 'Bole, Addis Ababa',
  paymentTermsDays: 30,
  notes: null,
  isActive: true,
};
const suppliers = on('GET', '/suppliers', ok({ suppliers: [supplier], total: 1 }));
const unit = (n: number, nameEn: string, factor: number, isPurchasable = true): ProductUnit => ({
  id: uuid(n),
  nameEn,
  nameAm: null,
  factor,
  isSellable: true,
  isPurchasable,
  isActive: true,
  barcodes: [],
});
const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const panadol = { id: uuid(21), internalCode: 'P000002', brandName: 'Panadol' };

const order: PurchaseOrder = {
  id: uuid(50),
  number: 'B01-PO-2026-000001',
  status: 'draft',
  branch: { id: uuid(60), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ', phone: '0116 000000', address: 'Bole road' },
  buyer: { nameEn: 'Test Pharmacy', nameAm: 'ሙከራ ፋርማሲ', tin: '0099887766', licenceNo: 'EFDA/R/1' },
  supplier: {
    id: supplier.id,
    code: supplier.code,
    name: supplier.name,
    tin: supplier.tin,
    phone: supplier.phone,
    email: null,
    address: supplier.address,
  },
  orderDate: '2026-12-10',
  expectedDate: null,
  notes: null,
  cancelReason: null,
  lines: [
    {
      id: uuid(70),
      lineNo: 1,
      productId: amoxil.id,
      internalCode: amoxil.internalCode,
      brandName: amoxil.brandName,
      productUnitId: uuid(31),
      unitNameEn: 'Box',
      unitNameAm: null,
      factor: 100,
      quantity: 5,
      estUnitCost: '450.0000',
      estLineTotal: '2250.00',
      receivedBaseQty: 0,
    },
  ],
  estTotal: '2250.00',
  createdAt: '2026-12-10T09:00:00+03:00',
  sentAt: null,
  closedAt: null,
  cancelledAt: null,
};

describe('Purchase orders', () => {
  it('lists the open orders; finance reads them but does not start new ones', async () => {
    const calls = fakeApi(
      signedIn(['finance.manage']),
      on(
        'GET',
        '/purchase-orders',
        ok({
          orders: [
            {
              id: order.id,
              number: order.number,
              status: 'sent',
              supplier: { id: supplier.id, code: supplier.code, name: supplier.name },
              orderDate: '2026-12-10',
              expectedDate: null,
              lines: 1,
              estTotal: '2250.00',
            },
          ],
          total: 1,
        }),
      ),
    );
    const { router } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await menuLink(user, 'Purchasing', 'Purchase orders'));
    expect(router.state.location.pathname).toBe('/purchase-orders');
    const row = (await screen.findByRole('link', { name: order.number })).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Ethio Pharma Import');
    expect(row).toHaveTextContent('ETB 2,250.00');
    expect(row).toHaveTextContent('Sent');
    expect(screen.queryByRole('link', { name: 'New order' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'cancelled');
    await screen.findByRole('link', { name: order.number });
    expect(calls.some((call) => call.path.includes('status=cancelled'))).toBe(true);
  });

  it('builds a draft from a product search and the reorder levels, then opens it', async () => {
    const suggestion: ReorderSuggestion = {
      productId: panadol.id,
      internalCode: panadol.internalCode,
      brandName: panadol.brandName,
      onHand: 5,
      onOrder: 0,
      reorderLevel: 50,
      productUnitId: uuid(41),
      unitNameEn: 'Carton',
      unitNameAm: null,
      factor: 200,
      quantity: 2,
    };
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      suppliers,
      on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })),
      on('GET', `/products/${amoxil.id}/units`, ok([unit(31, 'Box', 100), unit(30, 'Capsule', 1, false)])),
      on('GET', `/products/${panadol.id}/units`, ok([unit(41, 'Carton', 200), unit(40, 'Tablet', 1)])),
      on('GET', '/purchase-orders/suggestions', ok([suggestion])),
      on('POST', '/purchase-orders', { status: 201, body: order }),
      on('GET', `/purchase-orders/${order.id}`, ok(order)),
    );
    const { router } = renderApp('/purchase-orders/new');
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Ethio Pharma Import (S00001)' });
    await user.selectOptions(screen.getByLabelText('Supplier'), supplier.id);
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox');
    await user.click(await screen.findByRole('button', { name: 'Amoxil (P000001)' }));
    const unitSelect = await screen.findByLabelText('Unit of Amoxil (P000001)');
    await within(unitSelect).findByRole('option', { name: 'Box (100)' });
    expect(within(unitSelect).queryByRole('option', { name: /Capsule/ })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Quantity of Amoxil (P000001)'));
    await user.type(screen.getByLabelText('Quantity of Amoxil (P000001)'), '5');
    await user.type(screen.getByLabelText('Expected cost of Amoxil (P000001)'), '450');
    await user.click(screen.getByRole('button', { name: 'Add what needs reordering' }));
    expect(await screen.findByText('1 line added from the reorder levels.')).toBeInTheDocument();
    await within(await screen.findByLabelText('Unit of Panadol (P000002)')).findByRole('option', {
      name: 'Carton (200)',
    });
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('heading', { name: `Purchase order ${order.number}` })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/purchase-orders/${order.id}`);
    expect(body(calls, 'POST', '/purchase-orders')).toEqual({
      supplierId: supplier.id,
      expectedDate: null,
      notes: null,
      lines: [
        { productUnitId: uuid(31), quantity: 5, estUnitCost: '450' },
        { productUnitId: uuid(41), quantity: 2, estUnitCost: null },
      ],
    });
  });

  it('checks quantities and costs before saving', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      suppliers,
      on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })),
      on('GET', `/products/${amoxil.id}/units`, ok([unit(31, 'Box', 100)])),
    );
    renderApp('/purchase-orders/new');
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Ethio Pharma Import (S00001)' });
    await user.selectOptions(screen.getByLabelText('Supplier'), supplier.id);
    await user.type(screen.getByLabelText('Add a product (name, code or barcode)'), 'amox');
    await user.click(await screen.findByRole('button', { name: 'Amoxil (P000001)' }));
    await user.clear(await screen.findByLabelText('Quantity of Amoxil (P000001)'));
    await user.type(screen.getByLabelText('Quantity of Amoxil (P000001)'), '0');
    await user.type(screen.getByLabelText('Expected cost of Amoxil (P000001)'), '-3');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('A whole number above zero.')).toBeInTheDocument();
    expect(screen.getByText('An amount in birr, up to 4 decimals.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/purchase-orders')).toBeUndefined();
  });

  it('sends a draft and cancels a sent order with a reason', async () => {
    const sent = { ...order, status: 'sent' as const, sentAt: '2026-12-10T10:00:00+03:00' };
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      on('GET', `/purchase-orders/${order.id}`, ok(order)),
      on('POST', `/purchase-orders/${order.id}/send`, ok(sent)),
      on('POST', `/purchase-orders/${order.id}/cancel`, (call) =>
        ok({ ...sent, status: 'cancelled', cancelReason: (call.body as { reason: string }).reason }),
      ),
    );
    renderApp(`/purchase-orders/${order.id}`);
    const user = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'Change' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as sent' }));
    expect(await screen.findByText('Sent')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel order' }));
    await user.type(screen.getByLabelText('Reason for cancelling'), 'Supplier out of stock');
    await user.click(screen.getByRole('button', { name: 'Cancel the order' }));
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(body(calls, 'POST', `/purchase-orders/${order.id}/cancel`)).toEqual({ reason: 'Supplier out of stock' });
    expect(screen.getAllByText('Supplier out of stock').length).toBeGreaterThan(0);
  });

  it('prints the order with the pharmacy, the supplier and DRAFT on a draft', async () => {
    fakeApi(signedIn(['finance.manage']), on('GET', `/purchase-orders/${order.id}`, ok(order)));
    renderApp(`/purchase-orders/${order.id}/print`);
    expect(await screen.findByRole('heading', { name: 'Purchase order' })).toBeInTheDocument();
    expect(screen.getByText('DRAFT')).toBeInTheDocument();
    expect(screen.getByText('Test Pharmacy').closest('div')).toHaveTextContent(
      'Test PharmacyBoleBole road · 0116 000000TIN 0099887766 · Licence EFDA/R/1',
    );
    expect(screen.getByText('Ethio Pharma Import')).toBeInTheDocument();
    expect(screen.getByText(order.number)).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('1P000001AmoxilBox (100)5ETB 450.0000ETB 2,250.00');
    expect(screen.getByRole('button', { name: 'Print or save as PDF' })).toBeInTheDocument();
  });
});
