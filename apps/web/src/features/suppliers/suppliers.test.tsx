import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Supplier, SupplierImportReport } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const ethio: Supplier = {
  id: '0190a6a2-0000-7000-8000-000000000001',
  code: 'S00001',
  name: 'Ethio Pharma Import',
  tin: '0012345678',
  licenceNo: 'AA/14/1/0001234/2015',
  contactName: 'Almaz Bekele',
  phone: '+251 911 234567',
  email: 'sales@ethiopharma.et',
  address: 'Bole, Addis Ababa',
  paymentTermsDays: 30,
  notes: null,
  isActive: true,
};
const cadila: Supplier = {
  ...ethio,
  id: '0190a6a2-0000-7000-8000-000000000002',
  code: 'CAD',
  name: 'Cadila',
  tin: null,
  phone: null,
  paymentTermsDays: 0,
};

const signedIn = (permissions: Parameters<typeof session>[0]['permissions']) =>
  on('GET', '/auth/session', ok(session({ permissions })));
const listed = on('GET', '/suppliers', ok({ suppliers: [cadila, ethio], total: 2 }));
const query = (call: Call) => new URLSearchParams(call.path.split('?')[1] ?? '');
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

describe('Suppliers', () => {
  it('lists suppliers for finance, without add or import, and finds them as you type', async () => {
    const calls = fakeApi(signedIn(['finance.manage']), listed);
    const { router } = renderApp('/suppliers');
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('CADCadila——Cash on deliveryYes');
    expect(rows[2]).toHaveTextContent('S00001Ethio Pharma Import0012345678+251 911 23456730 daysYes');
    expect(screen.queryByRole('link', { name: 'Add supplier' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Suppliers' })).toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Search'), '0012');
    await waitFor(() => expect(router.state.location.search).toBe('?q=0012'));
    await waitFor(() => expect(query(calls.at(-1) as Call).get('search')).toBe('0012'));
    expect(query(calls.at(-1) as Call).get('status')).toBe('active');
  });

  it('is not open to a user without purchasing or finance', async () => {
    fakeApi(signedIn(['pos.sell']));
    renderApp('/suppliers');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Suppliers' })).not.toBeInTheDocument();
  });

  it('shows a supplier, with Edit only for purchasing', async () => {
    fakeApi(signedIn(['finance.manage']), on('GET', `/suppliers/${ethio.id}`, ok(ethio)));
    renderApp(`/suppliers/${ethio.id}`);
    expect(await screen.findByRole('heading', { name: 'Ethio Pharma Import' })).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    expect(screen.getByText('0012345678')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('adds a supplier: empty fields are sent as none, and the form checks TIN and terms as the API does', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      listed,
      on('POST', '/suppliers', { status: 201, body: ethio }),
      on('GET', `/suppliers/${ethio.id}`, ok(ethio)),
    );
    const { router } = renderApp('/suppliers');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Add supplier' }));
    await user.type(screen.getByLabelText('Name'), ' Ethio Pharma Import ');
    await user.type(screen.getByLabelText('TIN'), '123');
    await user.clear(screen.getByLabelText('Payment terms (days)'));
    await user.type(screen.getByLabelText('Payment terms (days)'), '400');
    await user.click(screen.getByRole('button', { name: 'Add supplier' }));
    expect(screen.getByLabelText('TIN')).toHaveAccessibleDescription(/ten digits/);
    expect(screen.getByLabelText('Payment terms (days)')).toHaveAttribute('aria-invalid', 'true');
    expect(body(calls, 'POST', '/suppliers')).toBeUndefined();

    await user.clear(screen.getByLabelText('TIN'));
    await user.type(screen.getByLabelText('TIN'), '0012 345 678');
    await user.clear(screen.getByLabelText('Payment terms (days)'));
    await user.type(screen.getByLabelText('Payment terms (days)'), '30');
    await user.click(screen.getByRole('button', { name: 'Add supplier' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/suppliers/${ethio.id}`));
    expect(body(calls, 'POST', '/suppliers')).toEqual({
      name: 'Ethio Pharma Import',
      tin: '0012 345 678',
      paymentTermsDays: 30,
      licenceNo: null,
      contactName: null,
      phone: null,
      email: null,
      address: null,
      notes: null,
    });
  });

  it('shows a taken TIN under the TIN', async () => {
    fakeApi(signedIn(['purchasing.manage']), on('POST', '/suppliers', fail(409, 'ALREADY_EXISTS', { field: 'tin' })));
    renderApp('/suppliers/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Other');
    await user.type(screen.getByLabelText('TIN'), '0012345678');
    await user.click(screen.getByRole('button', { name: 'Add supplier' }));
    expect(await screen.findByText('Another supplier has this TIN.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('edits and deactivates a supplier, keeping its code', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      on('GET', `/suppliers/${ethio.id}`, ok(ethio)),
      on('PATCH', `/suppliers/${ethio.id}`, ok({ ...ethio, isActive: false })),
    );
    renderApp(`/suppliers/${ethio.id}/edit`);
    const user = userEvent.setup();
    expect(await screen.findByText('S00001')).toBeInTheDocument();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('E-mail'));
    await user.click(screen.getByRole('checkbox', { name: /Active/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(body(calls, 'PATCH', `/suppliers/${ethio.id}`)).toMatchObject({ email: null, isActive: false }),
    );
  });
});

describe('Supplier import', () => {
  const report: SupplierImportReport = {
    rows: 2,
    rowsWithErrors: 0,
    rowsWithWarnings: 1,
    issues: [{ row: 3, column: 'tin', severity: 'warning', code: 'no_tin', value: null, message: '' }],
    moreIssues: 0,
  };
  const CSV = 'Name,TIN,Payment terms days\nEthio Pharma Import,0012345678,30\nCadila,,\n';

  it('checks the file, names supplier issues, then imports every row', async () => {
    const calls = fakeApi(
      signedIn(['purchasing.manage']),
      listed,
      on('POST', '/imports/suppliers/check', ok(report)),
      on('POST', '/imports/suppliers', { status: 201, body: { imported: 2 } }),
    );
    const { router } = renderApp('/suppliers');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Import' }));
    expect(router.state.location.pathname).toBe('/suppliers/import');
    await user.upload(screen.getByLabelText('File (.csv or .xlsx)'), new File([CSV], 'suppliers.csv'));
    expect(await screen.findByText('2 rows checked: 0 with errors, 1 with warnings.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/imports/suppliers/check')).toEqual({
      fileName: 'suppliers.csv',
      rows: [
        { row: 2, name: 'Ethio Pharma Import', tin: '0012345678', payment_terms_days: '30' },
        { row: 3, name: 'Cadila' },
      ],
    });
    expect(within(screen.getByRole('table')).getAllByRole('row')[1]).toHaveTextContent(
      '3tinWarning: No TIN: needed for withholding and tax reports',
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 2 suppliers' }));
    expect(await screen.findByText('2 suppliers were imported.')).toBeInTheDocument();
    expect(body(calls, 'POST', '/imports/suppliers')).toEqual({
      fileName: 'suppliers.csv',
      rows: [
        { row: 2, name: 'Ethio Pharma Import', tin: '0012345678', payment_terms_days: '30' },
        { row: 3, name: 'Cadila' },
      ],
    });
    expect(screen.getByRole('link', { name: 'Open the supplier list' })).toHaveAttribute('href', '/suppliers');
  });

  it('names a supplier-specific error, and a missing name column before any check', async () => {
    fakeApi(
      signedIn(['purchasing.manage']),
      on(
        'POST',
        '/imports/suppliers/check',
        ok({
          ...report,
          rowsWithErrors: 1,
          issues: [{ row: 2, column: 'tin', severity: 'error', code: 'tin_taken', value: '0012345678', message: '' }],
        }),
      ),
    );
    renderApp('/suppliers/import');
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('File (.csv or .xlsx)'), new File(['TIN\n1\n'], 'a.csv'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file has no column name. Use the template.');
    await user.upload(screen.getByLabelText('File (.csv or .xlsx)'), new File([CSV], 'suppliers.csv'));
    expect(await screen.findByText(/A supplier with TIN 0012345678 already exists/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument();
  });
});
