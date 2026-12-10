import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Batch, BatchSummary, Recall } from '@pms/shared';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const store = { id: uuid(6), nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store' as const };
const quarantine = { id: uuid(7), nameEn: 'Quarantine', nameAm: 'ማቆያ', kind: 'quarantine' as const };
const summary: BatchSummary = {
  id: uuid(30),
  product: amoxil,
  batchNo: 'AM2301',
  expiryDate: '2028-03-31',
  expiryPrecision: 'month',
  status: 'ok',
  onHand: 500,
};
const batch: Batch = {
  ...summary,
  mfgDate: null,
  history: [],
  lots: [
    {
      lotId: uuid(40),
      source: 'receipt',
      receivedAt: '2026-12-01T09:00:00.000+03:00',
      onHand: 500,
      document: { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' },
    },
  ],
  stock: [{ lotId: uuid(40), location: store, quantity: 500 }],
  movements: [
    {
      lotId: uuid(40),
      businessDate: '2026-12-01',
      at: '2026-12-01T09:00:00.000+03:00',
      movementType: 'receipt',
      location: store,
      quantity: 500,
      document: { type: 'GRN', id: uuid(50), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' },
    },
  ],
};

describe('batches', () => {
  it('lists batches and offers a recall only to those who decide on quarantine', async () => {
    fakeApi(signedIn(['reports.stock']), on('GET', '/batches', ok({ batches: [summary], total: 1 })));
    renderApp('/batches');
    const row = await screen.findByRole('row', { name: /AM2301/ });
    expect(row).toHaveTextContent('Amoxil (P000001)');
    expect(row).toHaveTextContent('03/2028');
    expect(row).toHaveTextContent('Can be sold');
    expect(screen.queryByRole('link', { name: 'Enter a recall' })).not.toBeInTheDocument();
  });

  it('traces a batch: where it came from, with the receipt and supplier, and where it went', async () => {
    fakeApi(signedIn(['reports.stock']), on('GET', `/batches/${batch.id}`, ok(batch)));
    renderApp(`/batches/${batch.id}`);
    expect(await screen.findByRole('heading', { name: 'Batch AM2301 of Amoxil' })).toBeInTheDocument();
    const cameFrom = screen.getByRole('table', { name: 'Where it came from' });
    expect(within(cameFrom).getByRole('link', { name: 'B01-GRN-2026-000001' })).toHaveAttribute(
      'href',
      `/goods-receipts/${uuid(50)}`,
    );
    expect(cameFrom).toHaveTextContent('Ethio Pharma Import');
    expect(screen.getByRole('table', { name: 'Where it went' })).toHaveTextContent('Received');
    expect(screen.queryByRole('button', { name: 'Block the batch' })).not.toBeInTheDocument();
  });

  it('blocks a batch with a reason and reference', async () => {
    const blocked: Batch = {
      ...batch,
      status: 'blocked',
      history: [
        {
          action: 'block',
          reason: 'Damaged cartons',
          reference: 'QA-7',
          recall: null,
          by: 'Pharmacist',
          at: '2026-12-10T10:00:00.000+03:00',
        },
      ],
    };
    let current = batch;
    const calls = fakeApi(
      signedIn(['batches.block']),
      // A change refetches every stock view, this batch included.
      on('GET', `/batches/${batch.id}`, () => ok(current)),
      on('POST', `/batches/${batch.id}/block`, () => {
        current = blocked;
        return ok(blocked);
      }),
    );
    renderApp(`/batches/${batch.id}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Block the batch' }));
    expect(screen.getByRole('button', { name: 'Block it' })).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), 'Damaged cartons');
    await user.type(screen.getByLabelText('Reference (optional)'), 'QA-7');
    await user.click(screen.getByRole('button', { name: 'Block it' }));
    expect(await screen.findByRole('table', { name: 'Status history' })).toHaveTextContent('Damaged cartons');
    expect(body(calls, 'POST', `/batches/${batch.id}/block`)).toEqual({ reason: 'Damaged cartons', reference: 'QA-7' });
    expect(screen.getByRole('button', { name: 'Unblock the batch' })).toBeInTheDocument();
  });
});

describe('recalls', () => {
  it('recalls the ticked batch numbers of a product, once confirmed', async () => {
    const recall: Recall = {
      id: uuid(60),
      number: 'B01-RCL-2026-000001',
      product: amoxil,
      reference: 'EFDA/REC/12',
      reason: 'Out of specification',
      createdAt: '2026-12-10T10:00:00.000+03:00',
      createdBy: 'Pharmacist',
      batches: [{ id: summary.id, batchNo: 'AM2301', expiryDate: '2028-03-31', expiryPrecision: 'month' }],
      moved: [{ lotId: uuid(40), batchNo: 'AM2301', from: store, to: quarantine, quantity: 500 }],
    };
    const calls = fakeApi(
      signedIn(['batches.block']),
      on('GET', '/products', ok({ products: [amoxil], total: 1, exactMatch: null })),
      on(
        'GET',
        '/batches',
        ok({ batches: [summary, { ...summary, id: uuid(31), batchNo: 'AM2302', onHand: 0 }], total: 2 }),
      ),
      on('POST', '/recalls', { status: 201, body: recall }),
      on('GET', `/recalls/${recall.id}`, ok(recall)),
    );
    renderApp('/recalls/new');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Add a product (name, code or barcode)'), 'amox{Enter}');
    await user.click(await screen.findByLabelText(/AM2301 · 03\/2028 · 500 base units here/));
    await user.type(screen.getByLabelText("Recall reference (authority's or manufacturer's)"), 'EFDA/REC/12');
    await user.type(screen.getByLabelText('Reason'), 'Out of specification');
    const submit = screen.getByRole('button', { name: 'Recall the batches' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByLabelText(/I understand/));
    await user.click(submit);
    expect(await screen.findByRole('heading', { name: 'Recall B01-RCL-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/recalls')).toEqual({
      productId: amoxil.id,
      batchNos: ['AM2301'],
      reference: 'EFDA/REC/12',
      reason: 'Out of specification',
    });
    expect(screen.getByRole('table', { name: 'Moved to Quarantine' })).toHaveTextContent('Quarantine');
    expect(screen.getByRole('link', { name: 'AM2301' })).toHaveAttribute('href', `/batches/${summary.id}`);
  });
});
