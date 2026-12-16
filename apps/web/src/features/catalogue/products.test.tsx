import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Generic, Product, ReferenceEntry } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { menuLink } from '../../tests/menu.js';
import { pick } from '../../tests/pick.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (n: number, code: string, nameEn: string, nameAm: string, isActive = true): ReferenceEntry => ({
  id: uuid(n),
  code,
  nameEn,
  nameAm,
  isActive,
});

const medicine = entry(1, 'medicine', 'Medicine', 'መድኃኒት');
const supply = entry(2, 'medical_supply', 'Medical supply', 'የሕክምና ቁሳቁስ');
const capsule = entry(3, 'capsule', 'Capsule', 'ካፕሱል');
const tablet = entry(4, 'tablet', 'Tablet', 'ኪኒን', false);
const amoxicillin: Generic = { id: uuid(10), innName: 'Amoxicillin', atcCode: 'J01CA04', notes: null, isActive: true };

const amoxil: Product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Amoxil',
  generic: { id: amoxicillin.id, innName: 'Amoxicillin' },
  strengthValue: '500',
  strengthUnit: 'mg',
  strengthText: null,
  dosageForm: tablet,
  route: null,
  category: medicine,
  therapeuticClass: null,
  manufacturer: null,
  country: null,
  storageCondition: null,
  productClass: 'rx',
  controlledSchedule: null,
  taxCategory: 'exempt',
  efdaRegNo: 'EFDA/1',
  isActive: true,
};

const LISTS = {
  categories: [medicine, supply],
  'dosage-forms': [capsule, tablet],
  routes: [],
  'therapeutic-classes': [],
  manufacturers: [],
  countries: [],
  'storage-conditions': [],
};

const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');

/** As the server answers a picker: the active ones when asked, matching every word typed in the name or code. */
function matching<T extends { isActive: boolean }>(items: T[], call: Call, text: (item: T) => string): T[] {
  const params = query(call);
  const words = (params.get('search') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((item) => params.get('status') !== 'active' || item.isActive)
    .filter((item) => words.every((word) => text(item).toLowerCase().includes(word)));
}

function api(permissions: string[], ...extra: Parameters<typeof fakeApi>) {
  return fakeApi(
    ...extra,
    on('GET', '/auth/session', ok(session({ permissions: permissions as never }))),
    on('GET', '/generics', (call) => ok(matching([amoxicillin], call, (g) => `${g.innName} ${g.atcCode ?? ''}`))),
    ...Object.entries(LISTS).map(([kind, list]) =>
      on('GET', `/reference/${kind}`, (call) => ok(matching(list, call, (e) => `${e.code} ${e.nameEn} ${e.nameAm}`))),
    ),
  );
}

describe('Product list', () => {
  it('is open to every signed-in user, without the add button', async () => {
    api([], on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await menuLink(user, 'Catalogue', 'Products'));
    const row = (await screen.findByRole('link', { name: 'Amoxil' })).closest('tr') as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['P000001', 'Amoxil', 'Amoxicillin', '500 mg', 'Tablet', 'Prescription only (Rx)', 'Yes']);
    expect(screen.getByRole('status')).toHaveTextContent('1–1 of 1');
    expect(screen.queryByRole('link', { name: 'Add product' })).not.toBeInTheDocument();
  });

  it('filters by search text, category, class and status, back to the first page', async () => {
    const calls = api([], on('GET', '/products', ok({ products: [amoxil], total: 120, exactMatch: null })));
    renderApp('/products');
    const user = userEvent.setup();
    await screen.findByRole('link', { name: 'Amoxil' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await vi.waitFor(() =>
      expect(query(calls.filter((c) => c.path.startsWith('/products')).at(-1) as Call).get('page')).toBe('2'),
    );
    expect(await screen.findByText('51–100 of 120')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'amox');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await pick(user, 'Category', 'medi', /^Medicine/);
    // Every category can be filtered by, active or not, found by what was typed.
    expect(calls.some((c) => c.path === '/reference/categories?search=medi&status=all&limit=9')).toBe(true);
    await user.selectOptions(screen.getByLabelText('Class'), 'Controlled');
    await user.selectOptions(screen.getByLabelText('Status'), 'All');
    await vi.waitFor(() =>
      expect(Object.fromEntries(query(calls.filter((c) => c.path.startsWith('/products')).at(-1) as Call))).toEqual({
        search: 'amox',
        categoryId: medicine.id,
        productClass: 'controlled',
        status: 'all',
        page: '1',
        pageSize: '50',
      }),
    );
  });
});

describe('Product search', () => {
  const augmentin: Product = { ...amoxil, id: uuid(22), internalCode: 'P000002', brandName: 'Augmentin' };
  const searches = (calls: Call[]) =>
    calls.filter((c) => c.path.startsWith('/products?')).map((c) => query(c).get('search'));

  it('follows the typing, keeps the search in the address and clears it with Escape', async () => {
    const calls = api([], on('GET', '/products', ok({ products: [amoxil, augmentin], total: 2, exactMatch: null })));
    const { router } = renderApp('/products?q=amox');
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    expect(box).toHaveValue('amox');
    expect(box).toHaveFocus();
    await screen.findByRole('link', { name: 'Augmentin' });
    expect(searches(calls)).toEqual(['amox']);

    const user = userEvent.setup();
    await user.type(box, 'il 500');
    await vi.waitFor(() => expect(router.state.location.search).toBe('?q=amoxil+500'));
    await vi.waitFor(() => expect(searches(calls).at(-1)).toBe('amoxil 500'));
    expect(searches(calls)).not.toContain('amoxi');

    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    await vi.waitFor(() => expect(router.state.location.search).toBe(''));
    expect(searches(calls).at(-1)).toBeNull();
  });

  it('opens the product of a scanned barcode on Enter', async () => {
    api(
      [],
      on('GET', '/products', (call) =>
        query(call).get('search') === '5012345678900'
          ? ok({ products: [amoxil], total: 1, exactMatch: { productId: amoxil.id, unitId: uuid(30), by: 'barcode' } })
          : ok({ products: [amoxil, augmentin], total: 2, exactMatch: null }),
      ),
      on('GET', `/products/${amoxil.id}`, ok(amoxil)),
    );
    const { router } = renderApp('/products');
    await screen.findByRole('link', { name: 'Augmentin' });
    await userEvent.setup().type(screen.getByRole('searchbox', { name: 'Search' }), '5012345678900{Enter}');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/products/${amoxil.id}`));
  });

  it('stays on the list when Enter finds several, and moves between box and results by keyboard', async () => {
    api([], on('GET', '/products', ok({ products: [amoxil, augmentin], total: 2, exactMatch: null })));
    const { router } = renderApp('/products');
    const box = await screen.findByRole('searchbox', { name: 'Search' });
    await screen.findByRole('link', { name: 'Augmentin' });
    const user = userEvent.setup();
    await user.type(box, 'a{Enter}');
    await vi.waitFor(() => expect(router.state.location.search).toBe('?q=a'));
    expect(router.state.location.pathname).toBe('/products');

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('link', { name: 'Amoxil' })).toHaveFocus();
    await user.keyboard('/');
    expect(box).toHaveFocus();
    expect(box).toHaveValue('a');
  });
});

describe('Product page', () => {
  it('shows the product, with Edit only for catalogue managers', async () => {
    api(['catalog.manage'], on('GET', `/products/${amoxil.id}`, ok(amoxil)));
    renderApp(`/products/${amoxil.id}`);
    expect(await screen.findByRole('heading', { name: 'Amoxil' })).toBeInTheDocument();
    expect(screen.getByText('Exempt')).toBeInTheDocument();
    expect(screen.getByText('EFDA/1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', `/products/${amoxil.id}/edit`);
  });

  it('refuses the edit form without catalog.manage', async () => {
    const calls = api([]);
    renderApp(`/products/${amoxil.id}/edit`);
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to open this page.');
    expect(calls.some((c) => c.path.startsWith('/products'))).toBe(false);
  });
});

describe('Product form', () => {
  it('adds a product: empty fields are sent as none, and the schedule is asked only for a controlled one', async () => {
    const calls = api(
      ['catalog.manage'],
      on('POST', '/products', (call) => ({ status: 201, body: { ...amoxil, ...(call.body as object), id: uuid(21) } })),
      on('GET', `/products/${uuid(21)}`, ok({ ...amoxil, id: uuid(21), brandName: 'Morphine' })),
    );
    const { router } = renderApp('/products/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Brand name'), 'Morphine');
    // A new product takes active entries only: the deactivated Tablet is not offered.
    await user.type(screen.getByRole('combobox', { name: 'Dosage form' }), 'tab');
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('combobox', { name: 'Dosage form' })).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(screen.getByRole('combobox', { name: 'Category' })).toBeInvalid();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    // Picked by keyboard: type, ↓, Enter.
    await user.type(screen.getByRole('combobox', { name: 'Category' }), 'supp');
    await screen.findByRole('option', { name: /^Medical supply/ });
    await user.clear(screen.getByRole('combobox', { name: 'Category' }));
    await user.type(screen.getByRole('combobox', { name: 'Category' }), 'med');
    await screen.findByRole('option', { name: /^Medical supply/ });
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /^Medical supply/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveValue('Medicine');
    await pick(user, 'Generic (INN)', 'j01', /^Amoxicillin/);
    await user.click(screen.getByRole('button', { name: 'Clear Generic (INN)' }));
    expect(screen.getByRole('combobox', { name: 'Generic (INN)' })).toHaveValue('');
    expect(screen.queryByLabelText('Schedule')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Class'), 'Controlled');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(screen.getByLabelText('Schedule')).toBeInvalid();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.selectOptions(screen.getByLabelText('Schedule'), 'Narcotic');
    await user.type(screen.getByLabelText('Strength value'), '10');
    await user.selectOptions(screen.getByLabelText('Unit'), 'mg/mL');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/products/${uuid(21)}`));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      brandName: 'Morphine',
      genericId: null,
      strengthValue: '10',
      strengthUnit: 'mg/mL',
      strengthText: null,
      dosageFormId: null,
      routeId: null,
      categoryId: medicine.id,
      therapeuticClassId: null,
      manufacturerId: null,
      countryId: null,
      storageConditionId: null,
      productClass: 'controlled',
      controlledSchedule: 'narcotic',
      taxCategory: 'standard',
      efdaRegNo: null,
    });
  });

  it("shows the server's objections under their fields, and a taken code under the code", async () => {
    let reply = fail(400, 'VALIDATION_FAILED', {
      issues: [
        {
          path: ['body', 'strengthText'],
          message: 'Give a single strength or a combination, not both',
          code: 'custom',
        },
      ],
    });
    api(
      ['catalog.manage'],
      on('POST', '/products', () => reply),
    );
    renderApp('/products/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Internal code'), 'AMX-1');
    await user.type(screen.getByLabelText('Brand name'), 'Amoxil');
    await pick(user, 'Category', 'medicine', /^Medicine/);
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(await screen.findByLabelText('Combination strengths')).toHaveAccessibleDescription(
      /Give a single strength or a combination, not both/,
    );
    reply = fail(409, 'ALREADY_EXISTS', { field: 'internalCode' });
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(await screen.findByText('This code is already used by another product.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("edits a product, keeping an entry deactivated since, and can't change the code", async () => {
    const calls = api(
      ['catalog.manage'],
      on('GET', `/products/${amoxil.id}`, ok(amoxil)),
      on('PATCH', `/products/${amoxil.id}`, (call) => ok({ ...amoxil, ...(call.body as object) })),
    );
    const { router } = renderApp(`/products/${amoxil.id}/edit`);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'Edit Amoxil' });
    expect(within(form).queryByLabelText('Internal code')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Dosage form' })).toHaveValue('Tablet');
    expect(screen.getByRole('combobox', { name: 'Generic (INN)' })).toHaveValue('Amoxicillin');
    expect(within(form).queryByLabelText('Tax category')).not.toBeInTheDocument();
    expect(within(form).getByText(/Tax category today: Exempt/)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Active/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/products/${amoxil.id}`));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
      dosageFormId: tablet.id,
      genericId: amoxicillin.id,
      isActive: false,
    });
    expect(calls.find((c) => c.method === 'PATCH')?.body).not.toHaveProperty('taxCategory');
  });
});

describe('Generics', () => {
  it('lists, adds and deactivates generics', async () => {
    const calls = api(
      ['catalog.manage'],
      on('POST', '/generics', (call) => ({
        status: 201,
        body: { ...amoxicillin, ...(call.body as object), id: uuid(11) },
      })),
      on('PATCH', `/generics/${amoxicillin.id}`, (call) => ok({ ...amoxicillin, ...(call.body as object) })),
    );
    renderApp('/generics');
    const user = userEvent.setup();
    expect(await screen.findByRole('cell', { name: 'Amoxicillin' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('INN name'), 'Paracetamol');
    await user.type(screen.getByLabelText('ATC code'), 'N2');
    await user.click(screen.getByRole('button', { name: 'Add generic' }));
    expect(screen.getByLabelText('ATC code')).toBeInvalid();
    await user.clear(screen.getByLabelText('ATC code'));
    await user.click(screen.getByRole('button', { name: 'Add generic' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        innName: 'Paracetamol',
        atcCode: null,
        notes: null,
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Edit Amoxicillin' }));
    await user.click(screen.getByLabelText(/Active/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        innName: 'Amoxicillin',
        atcCode: 'J01CA04',
        notes: null,
        isActive: false,
      }),
    );
  });
});
