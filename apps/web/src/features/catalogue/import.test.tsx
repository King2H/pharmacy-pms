import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProductImportReport, ProductImportRequest } from '@pms/shared';
import { readXlsx, writeXlsx } from '../../lib/xlsx.js';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const CSV =
  'brand_name,generic,category,product_class,price\nAmoxil,Amoxicillin,Medicine,rx,12\n\nPanadol,,Medicine,otc,5\n';
const file = (content: BlobPart, name = 'products.csv') => new File([content], name);

const report = (overrides: Partial<ProductImportReport> = {}): ProductImportReport => ({
  rows: 2,
  rowsWithErrors: 0,
  rowsWithWarnings: 1,
  issues: [
    {
      row: 2,
      column: 'generic',
      severity: 'warning',
      code: 'will_create',
      value: 'Amoxicillin',
      message: 'Not known yet: it will be created',
    },
  ],
  moreIssues: 0,
  toCreate: { generics: ['Amoxicillin'], manufacturers: [] },
  ...overrides,
});

const withErrors = report({
  rowsWithErrors: 1,
  issues: [
    { row: 4, column: 'product_class', severity: 'error', code: 'invalid', value: 'maybe', message: '' },
    ...report().issues,
  ],
  moreIssues: 3,
});

function api(...handlers: Parameters<typeof fakeApi>) {
  return fakeApi(
    ...handlers,
    on('GET', '/auth/session', ok(session({ permissions: ['catalog.manage'] }))),
    on('GET', '/products', ok({ products: [], total: 0, exactMatch: null })),
    on('GET', '/reference/categories', ok([])),
  );
}

const sent = (calls: Call[], path: string) => calls.find((call) => call.path === path)?.body as ProductImportRequest;

async function choose(content: BlobPart = CSV, name?: string) {
  const user = userEvent.setup();
  await user.upload(await screen.findByLabelText('File (.csv or .xlsx)'), file(content, name));
  return user;
}

describe('Product import', () => {
  it('is reached from the product list by catalogue managers', async () => {
    api();
    const { router } = renderApp('/products');
    await userEvent.setup().click(await screen.findByRole('link', { name: 'Import' }));
    expect(router.state.location.pathname).toBe('/products/import');
    expect(screen.getByRole('heading', { name: 'Import products' })).toBeInTheDocument();
  });

  it('checks the file, asks to confirm new entries, then imports every row', async () => {
    const calls = api(
      on('POST', '/imports/products/check', ok(report())),
      on('POST', '/imports/products', {
        status: 201,
        body: { imported: 2, createdGenerics: 1, createdManufacturers: 0 },
      }),
    );
    renderApp('/products/import');
    const user = await choose();

    expect(await screen.findByText('2 rows checked: 0 with errors, 1 with warnings.')).toBeInTheDocument();
    expect(sent(calls, '/imports/products/check')).toEqual({
      fileName: 'products.csv',
      rows: [
        { row: 2, brand_name: 'Amoxil', generic: 'Amoxicillin', category: 'Medicine', product_class: 'rx' },
        { row: 4, brand_name: 'Panadol', category: 'Medicine', product_class: 'otc' },
      ],
      create: { generics: [], manufacturers: [] },
    });
    expect(screen.getByText('These columns are not used, and are ignored: price.')).toBeInTheDocument();
    const row = within(screen.getByRole('table')).getAllByRole('row')[1] as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['2', 'generic', 'Warning: “Amoxicillin” is new and will be created']);

    const importButton = screen.getByRole('button', { name: 'Import 2 products' });
    expect(importButton).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Create these generics and manufacturers/ }));
    await user.click(importButton);
    expect(await screen.findByText('2 products were imported.')).toBeInTheDocument();
    expect(screen.getByText('New: 1 generics and 0 manufacturers.')).toBeInTheDocument();
    expect(sent(calls, '/imports/products').create).toEqual({ generics: ['Amoxicillin'], manufacturers: [] });
    expect(screen.getByRole('link', { name: 'Open the product list' })).toHaveAttribute('href', '/products');
  });

  it('lists errors first and offers no import while a row has one', async () => {
    api(on('POST', '/imports/products/check', ok(withErrors)));
    renderApp('/products/import');
    await choose();
    expect(await screen.findByRole('alert')).toHaveTextContent('Correct the rows with errors in your file');
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('4product_classError: “maybe” is not valid here');
    expect(screen.getByText('…and 3 more not listed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the new check when the catalogue changed before the import', async () => {
    api(
      on('POST', '/imports/products/check', ok(report({ toCreate: { generics: [], manufacturers: [] }, issues: [] }))),
      on('POST', '/imports/products', fail(422, 'IMPORT_NOT_VALID', { report: withErrors })),
    );
    renderApp('/products/import');
    const user = await choose();
    await user.click(await screen.findByRole('button', { name: 'Import 2 products' }));
    expect(
      await screen.findByText('The catalogue changed since the check. Here is the new check.'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 rows checked: 1 with errors, 1 with warnings.')).toBeInTheDocument();
  });

  it('says what is wrong with a file before sending it, and reads Excel files', async () => {
    const calls = api(on('POST', '/imports/products/check', ok(report())));
    renderApp('/products/import');
    await choose('name,price\nAmoxil,12\n');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file has no column brand_name, category, product_class. Use the template.',
    );
    await choose('brand_name,category,product_class\n');
    expect(await screen.findByRole('alert')).toHaveTextContent('The file has no product rows.');
    await choose('not a workbook', 'products.xlsx');
    expect(await screen.findByRole('alert')).toHaveTextContent('This file could not be read.');
    expect(calls.some((call) => call.path.startsWith('/imports'))).toBe(false);

    const workbook = writeXlsx([
      {
        name: 'Sheet',
        rows: [
          ['Brand name', 'Category', 'Product class'],
          ['Amoxil', 'Medicine', 'rx'],
        ],
      },
    ]);
    await choose(new Uint8Array(workbook), 'list.XLSX');
    await screen.findByText('2 rows checked: 0 with errors, 1 with warnings.');
    expect(sent(calls, '/imports/products/check')).toMatchObject({
      fileName: 'list.XLSX',
      rows: [{ row: 2, brand_name: 'Amoxil', category: 'Medicine', product_class: 'rx' }],
    });
  });

  it('refuses a file with more rows than one import takes', async () => {
    api();
    renderApp('/products/import');
    await choose(`brand_name,category,product_class\n${'A,Medicine,otc\n'.repeat(20_001)}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file has 20001 rows; at most 20000 can be imported at once.',
    );
  });

  it('downloads the templates: Excel with a Help sheet, CSV with a byte-order mark', async () => {
    api();
    const saved: Blob[] = [];
    URL.createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return 'blob:template';
    };
    URL.revokeObjectURL = () => undefined;
    renderApp('/products/import');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Excel template' }));
    await user.click(screen.getByRole('button', { name: 'CSV template' }));

    const sheet = readXlsx(await (saved[0] as Blob).arrayBuffer());
    expect(sheet[0]).toContain('brand_name');
    expect(sheet).toHaveLength(1);
    const csv = new Uint8Array(await (saved[1] as Blob).arrayBuffer());
    expect([...csv.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(csv)).toMatch(/^internal_code,brand_name,generic,/);
  });
});
