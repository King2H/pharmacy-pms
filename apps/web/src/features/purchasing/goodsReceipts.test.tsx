import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BranchLocationEntry, GoodsReceipt, ProductUnit, PurchaseOrder } from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const supplier = { id: uuid(1), code: 'S00001', name: 'Ethio Pharma Import' };
const suppliers = on(
  'GET',
  '/suppliers',
  ok({
    suppliers: [
      {
        ...supplier,
        tin: null,
        licenceNo: null,
        contactName: null,
        phone: null,
        email: null,
        address: null,
        paymentTermsDays: 30,
        notes: null,
        isActive: true,
      },
    ],
    total: 1,
  }),
);
const shop: BranchLocationEntry = {
  id: uuid(5),
  nameEn: 'Dispensary',
  nameAm: 'መሸጫ',
  kind: 'sellable',
  isDefault: true,
  isActive: true,
};
const store: BranchLocationEntry = { ...shop, id: uuid(6), nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' };
const locations = on('GET', '/locations', ok([shop, store]));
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

const order = {
  id: uuid(50),
  number: 'B01-PO-2026-000001',
  status: 'partially_received',
  supplier: { ...supplier, tin: null, phone: null, email: null, address: null },
  orderDate: '2026-12-01',
  expectedDate: null,
  notes: null,
  cancelReason: null,
  estTotal: '2250.00',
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
      receivedBaseQty: 200,
    },
  ],
} as unknown as PurchaseOrder;

const receipt: GoodsReceipt = {
  id: uuid(80),
  number: 'B01-GRN-2026-000001',
  status: 'draft',
  supplier,
  purchaseOrder: { id: order.id, number: order.number },
  supplierInvoiceNo: 'INV-1001',
  invoiceDate: '2026-12-10',
  postedDate: null,
  total: '1350.00',
  createdAt: '2026-12-10T09:00:00+03:00',
  invoiceTaxAmount: '0.00',
  invoiceTotal: '1350.00',
  notes: null,
  cancelReason: null,
  lines: [
    {
      id: uuid(90),
      lineNo: 1,
      purchaseOrderLineId: uuid(70),
      productId: amoxil.id,
      internalCode: amoxil.internalCode,
      brandName: amoxil.brandName,
      productUnitId: uuid(31),
      unitNameEn: 'Box',
      unitNameAm: null,
      factor: 100,
      batchNo: 'AM-2401',
      mfgDate: null,
      expiryDate: '2028-03-31',
      expiryPrecision: 'month',
      paidQty: 3,
      bonusQty: 1,
      unitCost: '450.0000',
      lineTotal: '1350.00',
      baseUnitCost: '3.3750',
      location: { id: shop.id, nameEn: shop.nameEn, nameAm: shop.nameAm },
      lotId: null,
      bonusLotId: null,
    },
  ],
  issues: [],
  postedAt: null,
  postedBy: null,
  cancelledAt: null,
};

describe('Goods receipts', () => {
  it('receives against an order: what is still to come is filled in, then saved as a draft', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      suppliers,
      locations,
      amoxilUnits,
      on('GET', `/purchase-orders/${order.id}`, ok(order)),
      on('POST', '/goods-receipts', { status: 201, body: receipt }),
      on('GET', `/goods-receipts/${receipt.id}`, ok(receipt)),
    );
    const { router } = renderApp(`/purchase-orders/${order.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Receive goods' }));
    expect(router.state.location.search).toBe(`?order=${order.id}`);
    expect(
      await screen.findByText(`Against purchase order ${order.number}: the lines still to come are filled in.`),
    ).toBeInTheDocument();
    const name = 'Amoxil (P000001)';
    expect(screen.getByLabelText(`Paid quantity of ${name}`)).toHaveValue('3');
    expect(screen.getByLabelText(`Cost per unit of ${name}`)).toHaveValue('450.0000');
    expect(screen.getByLabelText(`Location of ${name}`)).toHaveValue(shop.id);
    await user.type(screen.getByLabelText('Supplier invoice number'), 'INV-1001');
    const vat = screen.getByLabelText("VAT on the supplier's invoice");
    expect(vat).toHaveValue('0');
    await user.clear(vat);
    await user.type(vat, '-5');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Write the VAT in birr, up to 2 decimals.')).toBeInTheDocument();
    await user.clear(vat);
    await user.type(vat, '202.50');
    expect(await screen.findByText('Letters, digits and / . _ - only, up to 40.')).toBeInTheDocument();
    expect(screen.getByText('A date (2027-03-15 or 15/03/2027) or a month (03/2027).')).toBeInTheDocument();
    await user.type(screen.getByLabelText(`Batch of ${name}`), 'am-2401');
    await user.type(screen.getByLabelText(`Expiry of ${name}`), '03/2028');
    await user.type(screen.getByLabelText(`Bonus quantity of ${name}`), '1');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('heading', { name: `Goods receipt ${receipt.number}` })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/goods-receipts/${receipt.id}`);
    expect(body(calls, 'POST', '/goods-receipts')).toEqual({
      supplierId: supplier.id,
      purchaseOrderId: order.id,
      supplierInvoiceNo: 'INV-1001',
      invoiceDate: null,
      invoiceTaxAmount: '202.50',
      notes: null,
      lines: [
        {
          purchaseOrderLineId: uuid(70),
          productUnitId: uuid(31),
          batchNo: 'AM-2401',
          mfgDate: null,
          expiry: '03/2028',
          paidQty: 3,
          bonusQty: 1,
          unitCost: '450.0000',
          locationId: shop.id,
        },
      ],
    });
  });

  it('adds the product and unit of a scanned barcode', async () => {
    fakeApi(
      signedIn(['purchasing.manage']),
      suppliers,
      locations,
      amoxilUnits,
      on(
        'GET',
        '/products',
        ok({ products: [amoxil], total: 1, exactMatch: { productId: amoxil.id, unitId: uuid(30), by: 'barcode' } }),
      ),
    );
    renderApp('/goods-receipts/new');
    const user = userEvent.setup();
    // Without an order, the supplier is found by search (#96).
    await pick(user, 'Supplier', 'ethio', 'Ethio Pharma Import (S00001)');
    expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveValue('Ethio Pharma Import (S00001)');
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), '6291234567890{Enter}');
    const unitSelect = await screen.findByLabelText('Unit of Amoxil (P000001)');
    await within(unitSelect).findByRole('option', { name: 'Capsule (1)' });
    expect(unitSelect).toHaveValue(uuid(30));
    expect(screen.getByLabelText('Add a product (name, code or barcode)')).toHaveValue('');
  });

  it('shows what posting would say, and posts only once the warnings are confirmed', async () => {
    const warned: GoodsReceipt = {
      ...receipt,
      issues: [
        {
          lineNo: 1,
          field: 'expiry',
          severity: 'warning',
          code: 'expires_soon',
          message: 'Expires in 90 days (within 180)',
        },
      ],
    };
    const posted: GoodsReceipt = {
      ...receipt,
      status: 'posted',
      postedDate: '2026-12-10',
      postedAt: '2026-12-10T10:00:00+03:00',
      postedBy: 'Buyer',
      lines: receipt.lines.map((line) => ({ ...line, lotId: uuid(99) })),
    };
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      on('GET', `/goods-receipts/${receipt.id}`, ok(warned)),
      on('POST', `/goods-receipts/${receipt.id}/post`, ok(posted)),
    );
    renderApp(`/goods-receipts/${receipt.id}`);
    const user = userEvent.setup();
    const warnings = await screen.findByRole('list', { name: 'To confirm' });
    expect(warnings).toHaveTextContent('Line 1: Expires soon (within the near-expiry threshold).');
    const post = screen.getByRole('button', { name: 'Post the receipt' });
    expect(post).toBeDisabled();
    expect(screen.getByRole('row', { name: /AM-2401/ })).toHaveTextContent('03/2028');
    await user.click(screen.getByLabelText('I have checked the warnings; post the receipt.'));
    await user.click(post);
    expect(await screen.findAllByText('Posted')).toHaveLength(2); // the status, and when it was posted
    expect(body(calls, 'POST', `/goods-receipts/${receipt.id}/post`)).toEqual({ confirmWarnings: true });
    expect(screen.queryByRole('button', { name: 'Post the receipt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('cannot post a receipt with errors', async () => {
    fakeApi(
      signedIn(['purchasing.manage']),
      on(
        'GET',
        `/goods-receipts/${receipt.id}`,
        ok({
          ...receipt,
          supplierInvoiceNo: null,
          issues: [
            { lineNo: null, field: 'supplierInvoiceNo', severity: 'error', code: 'invoice_required', message: 'x' },
            { lineNo: 1, field: 'expiry', severity: 'error', code: 'expired', message: 'x' },
          ],
        }),
      ),
    );
    renderApp(`/goods-receipts/${receipt.id}`);
    const errors = await screen.findByRole('list', { name: 'To correct' });
    expect(
      within(errors)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(["Enter the supplier's invoice number.", 'Line 1: Expired: it cannot be received.']);
    expect(screen.getByRole('button', { name: 'Post the receipt' })).toBeDisabled();
    expect(screen.queryByLabelText('I have checked the warnings; post the receipt.')).not.toBeInTheDocument();
  });
});
