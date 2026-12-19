import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PurchaseSummary } from '@pms/shared';
import { captureDownloads } from '../../tests/downloads.js';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));

const totals = {
  receipts: 2,
  paidBaseUnits: 2200,
  bonusBaseUnits: 200,
  paidTotal: '9740.00',
  returns: 1,
  returnedBaseUnits: 150,
  returnedValue: '675.00',
  netTotal: '9065.00',
};
const reply = (call: Call): PurchaseSummary => {
  const query = new URLSearchParams(call.path.split('?')[1]);
  const by = query.get('by') as PurchaseSummary['by'];
  const from = query.get('from') as string;
  const to = query.get('to') as string;
  if (by === 'product')
    return {
      from,
      to,
      by,
      rows: [
        {
          id: uuid(20),
          code: 'P000001',
          name: 'Amoxil 500',
          ...totals,
          receipts: 2,
          paidBaseUnits: 2000,
          netTotal: '8825.00',
        },
      ],
      totals,
    };
  return {
    from,
    to,
    by,
    rows: [
      {
        id: uuid(10),
        code: 'S0002',
        name: 'Addis Med Supply',
        receipts: 1,
        paidBaseUnits: 1000,
        bonusBaseUnits: 200,
        paidTotal: '5000.00',
        returns: 0,
        returnedBaseUnits: 0,
        returnedValue: '0.00',
        netTotal: '5000.00',
      },
      {
        id: uuid(11),
        code: 'S0001',
        name: 'Ethio Pharma Import',
        receipts: 1,
        paidBaseUnits: 1200,
        bonusBaseUnits: 0,
        paidTotal: '4740.00',
        returns: 1,
        returnedBaseUnits: 150,
        returnedValue: '675.00',
        netTotal: '4065.00',
      },
    ],
    totals,
  };
};

describe('purchases summary (#140)', () => {
  it('sums the month by supplier, with returns, and opens a supplier in the purchase history', async () => {
    const calls = fakeApi(
      signedIn(['costs.view']),
      on('GET', '/purchase-summary', (call) => ok(reply(call))),
    );
    const { router } = renderApp('/purchase-summary');
    const ethio = await screen.findByRole('row', { name: /Ethio Pharma Import/ });
    expect(ethio).toHaveTextContent('ETB 675.00');
    expect(ethio).toHaveTextContent('ETB 4,065.00');
    expect(screen.getByRole('row', { name: /Total/ })).toHaveTextContent('ETB 9,065.00');
    const asked = calls.find((call) => call.path.startsWith('/purchase-summary'))!;
    const query = new URLSearchParams(asked.path.split('?')[1]);
    expect(query.get('by')).toBe('supplier');

    await userEvent.setup().click(within(ethio).getByRole('link', { name: 'Ethio Pharma Import' }));
    expect(router.state.location.pathname).toBe('/purchase-history');
    const opened = new URLSearchParams(router.state.location.search);
    expect([opened.get('supplier'), opened.get('from'), opened.get('to')]).toEqual([
      uuid(11),
      query.get('from'),
      query.get('to'),
    ]);
  });

  it('regroups by product and exports what it shows, with the totals', async () => {
    fakeApi(
      signedIn(['purchasing.manage']),
      on('GET', '/purchase-summary', (call) => ok(reply(call))),
    );
    const files = captureDownloads();
    renderApp('/purchase-summary');
    await screen.findByRole('row', { name: /Addis Med Supply/ });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('By'), 'product');
    expect(await screen.findByRole('columnheader', { name: 'Product' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Amoxil 500' }).getAttribute('href')).toContain(`product=${uuid(20)}`);

    await user.click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toHaveLength(1));
    expect(files.names[0]).toMatch(/^purchases-by-product-/);
    const csv = await files.text(0);
    expect(csv).toContain('P000001');
    expect(csv).toContain('9065.00');
  });

  it('is for those who see purchases or costs', async () => {
    fakeApi(signedIn(['pos.sell']));
    renderApp('/purchase-summary');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});
