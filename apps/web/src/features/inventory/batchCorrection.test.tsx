import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Batch, BatchCorrection, BatchSales } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const store = { id: uuid(6), nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' as const };
const grn = { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' };
const batch: Batch = {
  id: uuid(30),
  product: amoxil,
  batchNo: 'AM2301',
  expiryDate: '2030-03-31',
  expiryPrecision: 'month',
  status: 'ok',
  onHand: 510,
  mfgDate: null,
  history: [],
  lots: [
    { lotId: uuid(40), source: 'receipt', receivedAt: '2026-12-01T09:00:00.000+03:00', onHand: 500, document: grn },
    {
      lotId: uuid(41),
      source: 'found',
      receivedAt: '2026-12-02T09:00:00.000+03:00',
      onHand: 10,
      document: { type: 'ADJ', id: uuid(51), number: 'B01-ADJ-2026-000001', party: null },
    },
  ],
  stock: [{ lotId: uuid(40), location: store, quantity: 500 }],
  movements: [],
};
const correction: BatchCorrection = {
  id: uuid(70),
  number: 'B01-BCR-2026-000001',
  businessDate: '2026-12-24',
  product: amoxil,
  from: {
    lotId: uuid(40),
    batch: { id: uuid(30), batchNo: 'AM2301', expiryDate: '2030-03-31', expiryPrecision: 'month' },
  },
  to: {
    lotId: uuid(42),
    batch: { id: uuid(31), batchNo: 'AM2301', expiryDate: '2028-03-31', expiryPrecision: 'month' },
  },
  document: { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001' },
  baseQuantity: 500,
  reason: 'Expiry typed from the invoice',
  createdBy: { id: uuid(9), name: 'Pharmacist' },
  createdAt: '2026-12-24T10:00:00.000+03:00',
};

describe('batch corrections', () => {
  it('corrects a receipt lot to the expiry on the pack and opens the correction', async () => {
    const calls = fakeApi(
      signedIn(['batches.block', 'batches.correct']),
      on('GET', `/batches/${batch.id}`, ok(batch)),
      on('POST', '/batch-corrections', ok(correction)),
      on('GET', `/batch-corrections/${correction.id}`, ok(correction)),
    );
    renderApp(`/batches/${batch.id}`);
    const user = userEvent.setup();
    const cameFrom = await screen.findByRole('table', { name: 'Where it came from' });
    const [, receiptRow, foundRow] = within(cameFrom).getAllByRole('row');
    // Found stock was not typed from a receipt: it has nothing to correct.
    expect(within(foundRow!).queryByRole('button')).not.toBeInTheDocument();
    await user.click(within(receiptRow!).getByRole('button', { name: 'Correct batch or expiry' }));

    expect(
      screen.getByRole('heading', { name: 'Correct the batch number or expiry of the lot from B01-GRN-2026-000001' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Batch number on the pack')).toHaveValue('AM2301');
    const expiry = screen.getByLabelText('Expiry on the pack');
    expect(expiry).toHaveValue('03/2030');
    expect(screen.getByRole('button', { name: 'Correct the batch' })).toBeDisabled();
    await user.clear(expiry);
    await user.type(expiry, '03/2028');
    await user.type(screen.getByLabelText('Why it was wrong'), 'Expiry typed from the invoice');
    await user.click(screen.getByRole('button', { name: 'Correct the batch' }));

    expect(await screen.findByRole('heading', { name: 'Batch correction B01-BCR-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/batch-corrections')).toEqual({
      lotId: uuid(40),
      batchNo: 'AM2301',
      expiry: '03/2028',
      reason: 'Expiry typed from the invoice',
    });
  });

  it('shows a correction with both batches linked to their trace', async () => {
    fakeApi(signedIn(['batches.correct']), on('GET', `/batch-corrections/${correction.id}`, ok(correction)));
    renderApp(`/batch-corrections/${correction.id}`);
    expect(await screen.findByRole('heading', { name: 'Batch correction B01-BCR-2026-000001' })).toBeInTheDocument();
    const page = screen.getByRole('region', { name: 'Batch correction B01-BCR-2026-000001' });
    expect(page).toHaveTextContent('Mistyped batchAM2301 · Expiry 03/2030');
    expect(page).toHaveTextContent('Corrected batchAM2301 · Expiry 03/2028');
    expect(page).toHaveTextContent('Units moved500');
    expect(page).toHaveTextContent('Expiry typed from the invoice');
    expect(screen.getByRole('link', { name: 'B01-GRN-2026-000001' })).toHaveAttribute(
      'href',
      `/goods-receipts/${uuid(50)}`,
    );
    const links = screen.getAllByRole('link', { name: 'AM2301' }).map((link) => link.getAttribute('href'));
    expect(links).toEqual([`/batches/${uuid(30)}`, `/batches/${uuid(31)}`]);
  });

  it('offers no correction without batches.correct, nor for a recalled batch', async () => {
    fakeApi(signedIn(['batches.block']), on('GET', `/batches/${batch.id}`, ok(batch)));
    const { unmount } = renderApp(`/batches/${batch.id}`);
    await screen.findByRole('table', { name: 'Where it came from' });
    expect(screen.queryByRole('button', { name: 'Correct batch or expiry' })).not.toBeInTheDocument();
    unmount();

    fakeApi(
      signedIn(['batches.block', 'batches.correct']),
      on('GET', `/batches/${batch.id}`, ok({ ...batch, status: 'recalled' })),
    );
    renderApp(`/batches/${batch.id}`);
    await screen.findByRole('table', { name: 'Where it came from' });
    expect(screen.queryByRole('button', { name: 'Correct batch or expiry' })).not.toBeInTheDocument();
  });

  it('shows the refusal when a lot cannot be corrected', async () => {
    fakeApi(
      signedIn(['batches.block', 'batches.correct']),
      on('GET', `/batches/${batch.id}`, ok(batch)),
      on('POST', '/batch-corrections', fail(409, 'BATCH_NOT_CORRECTABLE', { reason: 'empty' })),
    );
    renderApp(`/batches/${batch.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Correct batch or expiry' }));
    await user.type(screen.getByLabelText('Why it was wrong'), 'Expiry mistyped');
    await user.click(screen.getByRole('button', { name: 'Correct the batch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This lot cannot be corrected');
  });

  it('the sales trace names the linked batch and the batch each sale went out under', async () => {
    const trace: BatchSales = {
      batch: { ...correction.to.batch, product: amoxil },
      linkedBatches: [correction.from.batch],
      sales: [
        {
          sale: { id: uuid(61), number: 'B01-SAL-2026-000009' },
          businessDate: '2026-12-24',
          given: 3,
          returned: 0,
          batchNos: ['AM2301'],
          voided: false,
          customer: null,
          prescription: null,
          patient: null,
        },
      ],
      totals: { given: 3, returned: 0, net: 3 },
      patientsShown: false,
    };
    fakeApi(signedIn(['batches.block']), on('GET', `/batches/${uuid(31)}/sales`, ok(trace)));
    renderApp(`/batches/${uuid(31)}/sales`);
    expect(
      await screen.findByText('Linked by a batch correction, the same stock under another number:', { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AM2301' })).toHaveAttribute('href', `/batches/${uuid(30)}`);
    expect(screen.getByRole('columnheader', { name: 'Batch' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /B01-SAL-2026-000009/ })).toHaveTextContent('AM2301');
  });
});
