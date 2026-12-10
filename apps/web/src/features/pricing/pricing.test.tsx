import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MarkupCapListResponse, PriceEntry, Product, ProductUnit } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const product: Product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Panadol',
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
  productClass: 'otc',
  controlledSchedule: null,
  taxCategory: 'standard',
  efdaRegNo: null,
  isActive: true,
};

const unit = (n: number, nameEn: string, factor: number, isSellable = true): ProductUnit => ({
  id: uuid(n),
  nameEn,
  nameAm: null,
  factor,
  isSellable,
  isPurchasable: true,
  isActive: true,
  barcodes: [],
});
const tablet = unit(30, 'Tablet', 1);
const strip = unit(31, 'Strip', 10);
const box = unit(32, 'Box', 100, false);

const entry = (n: number, unitId: string, price: string, status: PriceEntry['status']): PriceEntry => ({
  id: uuid(n),
  unitId,
  price,
  effectiveFrom: '2026-12-01T09:00:00.000Z',
  status,
  setBy: 'Abebe Kebede',
  setAt: '2026-12-01T09:00:00.000Z',
  cancelledBy: null,
  cancelledAt: null,
});

const base = `/products/${product.id}`;

function api(permissions: string[], prices: PriceEntry[], ...extra: Parameters<typeof fakeApi>) {
  return fakeApi(
    ...extra,
    on('GET', '/auth/session', ok(session({ permissions: permissions as never }))),
    on('GET', base, ok(product)),
    on('GET', `${base}/units`, ok([box, strip, tablet])),
    on('GET', `${base}/prices`, ok({ prices, markupCapPercent: '25.00' })),
    on('GET', `${base}/stock-level`, ok({ branchId: uuid(99), level: null })),
    on('GET', `${base}/stock`, ok({ productId: uuid(1), onHand: 0, sellable: 0, lots: [] })),
  );
}

const pricesTable = async () => within((await screen.findByRole('region', { name: 'Selling prices' })) as HTMLElement);
const rowOf = async (name: string) =>
  (await (await pricesTable()).findByRole('rowheader', { name })).closest('tr') as HTMLElement;
const changes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET');

describe('Selling prices', () => {
  it('shows current prices of sellable units, per base unit, and flags a pack dearer than singles', async () => {
    api([], [entry(40, strip.id, '55.00', 'current'), entry(41, tablet.id, '5.00', 'current')]);
    renderApp(base);
    const row = await rowOf('Strip');
    const cells = within(row).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('ETB 55.00');
    expect(cells[1]).toHaveTextContent(/^ETB 5.50Dearer/);
    expect(cells[1]).toHaveTextContent('Dearer per unit than selling singly');
    expect((await pricesTable()).queryByRole('rowheader', { name: 'Box' })).not.toBeInTheDocument();
    expect(screen.getByText('This category has a maximum markup of 25.00% over cost.')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: /New price/ })).not.toBeInTheDocument();
  });

  it('sets a price at once, checking the amount, and tells when the cap is not checked yet', async () => {
    const calls = api(
      ['prices.change'],
      [],
      on('POST', `${base}/units/${strip.id}/prices`, {
        status: 201,
        body: { price: entry(42, strip.id, '45.00', 'current'), markup: { status: 'no_cost', capPercent: '25.00' } },
      }),
    );
    renderApp(base);
    const user = userEvent.setup();
    const form = within(await screen.findByRole('form', { name: 'New price for Strip' }));
    await user.type(form.getByLabelText('New price for Strip in birr'), '45.555');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByText(/A price in birr above zero/)).toBeInTheDocument();
    expect(changes(calls)).toHaveLength(0);
    await user.clear(form.getByLabelText('New price for Strip in birr'));
    await user.type(form.getByLabelText('New price for Strip in birr'), '45.50');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByRole('status')).toHaveTextContent('The maximum markup is checked once a cost is known');
    expect(changes(calls)[0]?.body).toEqual({ price: '45.50', effectiveFrom: null });
  });

  it('warns about a markup above the cap, and shows the highest price when the cap blocks', async () => {
    let blocked = false;
    api(
      ['prices.change'],
      [],
      on('POST', `${base}/units/${tablet.id}/prices`, () =>
        blocked
          ? fail(422, 'MARKUP_ABOVE_CAP', { maxPrice: '5.00', capPercent: '25.00' })
          : {
              status: 201,
              body: {
                price: entry(43, tablet.id, '6.00', 'current'),
                markup: { status: 'above_cap', capPercent: '25.00', markupPercent: '50.00', maxPrice: '5.00' },
              },
            },
      ),
    );
    renderApp(base);
    const user = userEvent.setup();
    const form = within(await screen.findByRole('form', { name: 'New price for Tablet' }));
    await user.type(form.getByLabelText('New price for Tablet in birr'), '6');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByRole('status')).toHaveTextContent('its markup of 50.00% is above the 25.00% maximum');
    blocked = true;
    await user.type(form.getByLabelText('New price for Tablet in birr'), '6');
    await user.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByText('Above the maximum markup of this category: at most ETB 5.00.')).toBeInTheDocument();
  });

  it('lists and cancels scheduled prices, and keeps the history', async () => {
    const scheduled = { ...entry(44, strip.id, '50.00', 'scheduled'), effectiveFrom: '2027-01-01T21:00:00.000Z' };
    const calls = api(
      ['prices.change'],
      [
        scheduled,
        entry(45, strip.id, '45.00', 'current'),
        { ...entry(46, strip.id, '40.00', 'cancelled'), cancelledBy: 'Sara' },
      ],
      on('POST', `${base}/prices/${scheduled.id}/cancel`, ok({ prices: [], markupCapPercent: null })),
    );
    renderApp(base);
    const user = userEvent.setup();
    const row = await rowOf('Strip');
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('ETB 50.00');
    await user.click(within(row).getByRole('button', { name: 'Cancel the scheduled price of Strip' }));
    await vi.waitFor(() =>
      expect(changes(calls).map((c) => c.path)).toEqual([`${base}/prices/${scheduled.id}/cancel`]),
    );
    await user.click(screen.getByText('Price history'));
    expect(screen.getByText('Cancelled by Sara')).toBeInTheDocument();
  });
});

describe('Markup caps', () => {
  const caps: MarkupCapListResponse = {
    mode: 'block',
    caps: [
      {
        categoryId: uuid(1),
        code: 'medicine',
        nameEn: 'Medicine',
        nameAm: 'መድኃኒት',
        isActive: true,
        maxMarkupPercent: '25.00',
      },
      {
        categoryId: uuid(2),
        code: 'cosmetic',
        nameEn: 'Cosmetics',
        nameAm: 'ውበት',
        isActive: true,
        maxMarkupPercent: null,
      },
    ],
  };

  it('is in the menu for those who change prices, and sets or removes a cap', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['prices.change'] }))),
      on('GET', '/markup-caps', ok(caps)),
      on('PUT', `/markup-caps/${uuid(1)}`, ok({ ...caps.caps[0], maxMarkupPercent: null })),
      on('PUT', `/markup-caps/${uuid(2)}`, ok({ ...caps.caps[1], maxMarkupPercent: '40.00' })),
    );
    renderApp('/');
    const user = userEvent.setup();
    await user.click(
      within(await screen.findByRole('navigation', { name: 'Main menu' })).getByRole('link', { name: 'Markup caps' }),
    );
    expect(await screen.findByText(/A price above the cap is refused/)).toBeInTheDocument();
    const medicine = screen.getByLabelText('Maximum markup for Medicine, in percent');
    expect(medicine).toHaveValue('25');
    await user.clear(medicine);
    await user.click(within(medicine.closest('tr') as HTMLElement).getByRole('button', { name: 'Save' }));
    const cosmetics = screen.getByLabelText('Maximum markup for Cosmetics, in percent');
    await user.type(cosmetics, '40.5.1');
    await user.click(within(cosmetics.closest('tr') as HTMLElement).getByRole('button', { name: 'Save' }));
    expect(screen.getByText(/A percentage up to 10000/)).toBeInTheDocument();
    await user.clear(cosmetics);
    await user.type(cosmetics, '40');
    await user.click(within(cosmetics.closest('tr') as HTMLElement).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(changes(calls)).toHaveLength(2));
    expect(changes(calls).map((c) => c.body)).toEqual([{ maxMarkupPercent: null }, { maxMarkupPercent: '40' }]);
  });

  it('is not for catalogue managers without prices.change', async () => {
    fakeApi(on('GET', '/auth/session', ok(session({ permissions: ['catalog.manage'] }))));
    renderApp('/markup-caps');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
  });
});
