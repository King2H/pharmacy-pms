import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Product, ProductUnit } from '@pms/shared';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const amoxil: Product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Amoxil',
  generic: null,
  strengthValue: '500',
  strengthUnit: 'mg',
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
};

const unit = (n: number, nameEn: string, factor: number, barcodes: ProductUnit['barcodes'] = []): ProductUnit => ({
  id: uuid(n),
  nameEn,
  nameAm: null,
  factor,
  isSellable: true,
  isPurchasable: factor > 1,
  isActive: true,
  barcodes,
});
const capsule = unit(30, 'Capsule', 1, [{ id: uuid(40), barcode: '4006381333931', source: 'manufacturer' }]);
const strip = unit(31, 'Strip', 10);

const base = `/products/${amoxil.id}`;

function api(permissions: string[], units: ProductUnit[], ...extra: Parameters<typeof fakeApi>) {
  return fakeApi(
    ...extra,
    on('GET', '/auth/session', ok(session({ permissions: permissions as never }))),
    on('GET', base, ok(amoxil)),
    on('GET', `${base}/units`, ok(units)),
    on('GET', `${base}/prices`, ok({ prices: [], markupCapPercent: null })),
    on('GET', `${base}/stock-level`, ok({ branchId: uuid(99), level: null })),
    on('GET', `${base}/stock`, ok({ productId: uuid(1), onHand: 0, sellable: 0, lots: [] })),
    on('GET', `${base}/tax-categories`, ok({ today: '2026-05-01', category: 'standard', changes: [] })),
  );
}

const rowOf = async (name: string) =>
  (
    await within(await screen.findByRole('region', { name: 'Units and barcodes' })).findByRole('rowheader', { name })
  ).closest('tr') as HTMLElement;

describe('Units and barcodes', () => {
  it('shows the units to every signed-in user, without changing anything', async () => {
    api([], [capsule, strip]);
    renderApp(base);
    const row = await rowOf('Strip');
    expect(within(row).getAllByRole('cell')[0]).toHaveTextContent('= 10 × Capsule');
    expect(within(await rowOf('Capsule')).getByText('4006381333931')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove barcode/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Print labels' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: /Add/ })).not.toBeInTheDocument();
  });

  it('adds the base unit first, with the factor fixed at 1', async () => {
    const calls = api(['catalog.manage'], [], on('POST', `${base}/units`, ok(capsule)));
    renderApp(base);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Add base unit' });
    expect(within(form).queryByLabelText('Base units in one')).not.toBeInTheDocument();
    await user.type(within(form).getByLabelText('Name (English)'), ' Capsule ');
    await user.click(within(form).getByRole('button', { name: 'Add base unit' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        nameEn: 'Capsule',
        nameAm: null,
        factor: 1,
        isSellable: true,
        isPurchasable: true,
      }),
    );
  });

  it('adds a pack unit, checking the factor and showing a taken one', async () => {
    const calls = api(
      ['catalog.manage'],
      [capsule],
      on('POST', `${base}/units`, fail(409, 'ALREADY_EXISTS', { field: 'factor' })),
    );
    renderApp(base);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Add pack unit' });
    await user.type(within(form).getByLabelText('Name (English)'), 'Box');
    await user.type(within(form).getByLabelText(/Base units in one/), '1');
    await user.click(within(form).getByRole('button', { name: 'Add pack unit' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await user.clear(within(form).getByLabelText(/Base units in one/));
    await user.type(within(form).getByLabelText(/Base units in one/), '100');
    await user.click(within(form).getByRole('button', { name: 'Add pack unit' }));
    expect(await within(form).findByText('This product already has a unit of that size.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ nameEn: 'Box', factor: 100 });
  });

  it('adds, generates and removes barcodes, and toggles a pack unit', async () => {
    const calls = api(
      ['catalog.manage'],
      [capsule, strip],
      on('POST', `${base}/units/${strip.id}/barcodes`, ok(strip)),
      on('DELETE', `${base}/units/${capsule.id}/barcodes/${uuid(40)}`, ok(capsule)),
      on('PATCH', `${base}/units/${strip.id}`, ok(strip)),
    );
    renderApp(base);
    const user = userEvent.setup();
    const row = await rowOf('Strip');
    const input = within(row).getByLabelText('Barcode for Strip');
    await user.type(input, '4006381333932');
    await user.click(within(row).getByRole('button', { name: 'Add' }));
    expect(within(row).getByText(/check digit/i)).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '4006381333931');
    await user.click(within(row).getByRole('button', { name: 'Add' }));
    await user.click(within(row).getByRole('button', { name: 'Generate an internal barcode for Strip' }));
    await user.click(screen.getByRole('button', { name: 'Remove barcode 4006381333931' }));
    await user.click(within(row).getByRole('checkbox', { name: 'Strip purchasable' }));
    await vi.waitFor(() => expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(4));
    expect(calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.body])).toEqual([
      ['POST', { barcode: '4006381333931' }],
      ['POST', { generate: true }],
      ['DELETE', undefined],
      ['PATCH', { isPurchasable: false }],
    ]);
    // The base unit is always active.
    expect(screen.queryByRole('checkbox', { name: 'Capsule active' })).not.toBeInTheDocument();
  });

  it('says when a barcode is already on another unit', async () => {
    api(
      ['catalog.manage'],
      [capsule, strip],
      on('POST', `${base}/units/${strip.id}/barcodes`, fail(409, 'ALREADY_EXISTS', { field: 'barcode' })),
    );
    renderApp(base);
    const user = userEvent.setup();
    const row = await rowOf('Strip');
    await user.type(within(row).getByLabelText('Barcode for Strip'), 'PAN-STRIP-01');
    await user.click(within(row).getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This barcode is already on another unit.');
  });
});

describe('Labels', () => {
  it('prints copies of a chosen barcode with the product name', async () => {
    const internal = { id: uuid(41), barcode: '2000000000015', source: 'internal' as const };
    api(['catalog.manage'], [capsule, { ...strip, barcodes: [internal] }]);
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(base);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Print labels' }));
    expect(await screen.findByRole('heading', { name: 'Labels: Amoxil' })).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'EAN-13 4006381333931' })).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('Barcode'), 'Strip · 2000000000015');
    await user.clear(screen.getByLabelText('Copies'));
    await user.type(screen.getByLabelText('Copies'), '3');
    expect(screen.getAllByRole('img', { name: 'EAN-13 2000000000015' })).toHaveLength(3);
    expect(screen.getAllByText('500 mg · Strip')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalled();
  });

  it('is only for catalogue managers', async () => {
    api([], [capsule]);
    renderApp(`${base}/labels`);
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
  });
});
