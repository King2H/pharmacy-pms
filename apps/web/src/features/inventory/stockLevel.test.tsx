import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Product, ProductUnit } from '@pms/shared';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Panadol',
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
  productClass: 'otc',
  controlledSchedule: null,
  taxCategory: 'standard',
  efdaRegNo: null,
  isActive: true,
} satisfies Product;
const tablet: ProductUnit = {
  id: uuid(30),
  nameEn: 'Tablet',
  nameAm: null,
  factor: 1,
  isSellable: true,
  isPurchasable: true,
  isActive: true,
  barcodes: [],
};
const base = `/products/${product.id}`;

function api(permissions: string[], level: unknown, ...extra: Parameters<typeof fakeApi>) {
  return fakeApi(
    ...extra,
    on('GET', '/auth/session', ok(session({ permissions: permissions as never }))),
    on('GET', base, ok(product)),
    on('GET', `${base}/units`, ok([tablet])),
    on('GET', `${base}/prices`, ok({ prices: [], markupCapPercent: null })),
    on('GET', `${base}/stock-level`, ok({ branchId: uuid(99), level })),
    on('GET', `${base}/stock`, ok({ productId: uuid(1), onHand: 0, sellable: 0, lots: [] })),
  );
}

describe('Stock levels', () => {
  it('shows the levels of the signed-in branch, in the base unit', async () => {
    api([], { minStock: 20, reorderLevel: 50, reorderQty: null });
    renderApp(base);
    const section = within(await screen.findByRole('region', { name: 'Stock levels at Bole' }));
    expect(await section.findByText('20 Tablet')).toBeInTheDocument();
    expect(section.getByText('50 Tablet')).toBeInTheDocument();
    expect(section.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('lets catalogue managers set them, the reorder level at least the minimum', async () => {
    const calls = api(
      ['catalog.manage'],
      null,
      on('PUT', `${base}/stock-level`, (call) => ok({ branchId: uuid(99), level: call.body })),
    );
    renderApp(base);
    const user = userEvent.setup();
    const form = within(await screen.findByRole('form', { name: 'Stock levels at Bole' }));
    expect(await form.findByText('Counted in Tablet.')).toBeInTheDocument();
    await user.type(form.getByLabelText('Minimum stock'), '50');
    await user.type(form.getByLabelText('Reorder level'), '20');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByText('At least the minimum stock.')).toBeInTheDocument();
    await user.clear(form.getByLabelText('Reorder level'));
    await user.type(form.getByLabelText('Reorder level'), '80');
    await user.type(form.getByLabelText('Reorder quantity'), '200');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByRole('status')).toHaveTextContent('Saved.');
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ minStock: 50, reorderLevel: 80, reorderQty: 200 });
  });
});
