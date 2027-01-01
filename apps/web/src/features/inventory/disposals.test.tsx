import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Disposal, QuarantineLot } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { captureDownloads } from '../../tests/downloads.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));
const body = (calls: Call[], method: string, path: string) =>
  calls.find((call) => call.method === method && call.path === path)?.body;

const quarantine = { id: uuid(7), nameEn: 'Quarantine', nameAm: 'ማቆያ', kind: 'quarantine' as const };
const amoxil = { id: uuid(20), internalCode: 'P000001', brandName: 'Amoxil' };
const lot = (n: number, quantity: number, reason: QuarantineLot['reason'], unitCost: string | null): QuarantineLot => ({
  lotId: uuid(n),
  location: quarantine,
  product: amoxil,
  batchId: uuid(n + 100),
  batchNo: `AM${n}`,
  expiryDate: '2026-10-31',
  expiryPrecision: 'month',
  batchStatus: 'ok',
  reason,
  quantity,
  unitCost,
  source: 'receipt',
  receivedFrom: { type: 'GRN', id: uuid(60), number: 'B01-GRN-2026-000001', party: 'Ethio Pharma Import' },
});

const disposal: Disposal = {
  id: uuid(90),
  number: 'B01-DSP-2026-000001',
  businessDate: '2026-12-10',
  method: 'incineration',
  methodNote: null,
  disposedOn: '2026-12-10',
  witnesses: [
    { name: 'Hana Tesfaye', role: 'Pharmacist' },
    { name: 'Dawit Alemu', role: 'EFDA inspector' },
  ],
  authorityReference: 'EFDA/DSP/123',
  note: null,
  lines: [
    {
      lineNo: 1,
      lot: { id: uuid(40), batchId: uuid(140), batchNo: 'AM40', expiryDate: '2026-10-31', expiryPrecision: 'month' },
      product: amoxil,
      location: quarantine,
      quantity: 30,
      unitCost: '2.5000',
      value: '75.0000',
    },
  ],
  quantity: 30,
  value: '75.0000',
  createdBy: 'Hana Tesfaye',
  createdAt: '2026-12-10T08:00:00.000+03:00',
} as unknown as Disposal;

describe('disposals', () => {
  it('lists the disposals of a period, and offers a new one only to those who dispose of stock', async () => {
    const calls = fakeApi(
      signedIn(['reports.stock']),
      on(
        'GET',
        '/disposals',
        ok({ disposals: [{ ...disposal, lines: 1, value: null }], total: 1, totals: { quantity: 30, value: null } }),
      ),
    );
    renderApp('/disposals');
    const row = await screen.findByRole('row', { name: /B01-DSP-2026-000001/ });
    // The period is this month to begin with (#140), and what it took out is summed.
    const asked = new URLSearchParams(calls.find((c) => c.path.startsWith('/disposals?'))!.path.split('?')[1]);
    expect(asked.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(asked.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByRole('status')).toHaveTextContent('1 disposal, 30 base units');
    expect(screen.getByRole('button', { name: 'Export to Excel' })).toBeEnabled();
    expect(row).toHaveTextContent('Incineration');
    expect(row).toHaveTextContent('EFDA/DSP/123');
    expect(row).toHaveTextContent('—');
    expect(screen.queryByRole('link', { name: 'Record a disposal' })).not.toBeInTheDocument();
  });

  it('exports every disposal of the period, not only the page shown (#140)', async () => {
    const summary = { ...disposal, lines: 1 };
    const calls = fakeApi(
      signedIn(['reports.stock', 'costs.view']),
      on('GET', '/disposals', (call) => {
        const page = new URLSearchParams(call.path.split('?')[1]).get('page');
        const second = { ...summary, id: uuid(99), number: 'B01-DSP-2026-000002' };
        return ok({
          disposals: page === '2' ? [second] : [summary],
          total: 2,
          totals: { quantity: 60, value: '150.0000' },
        });
      }),
    );
    const files = captureDownloads();
    renderApp('/disposals');
    await screen.findByRole('row', { name: /B01-DSP-2026-000001/ });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export to CSV' }));
    await vi.waitFor(() => expect(files.names).toHaveLength(1));
    const csv = await files.text(0);
    expect(csv).toContain('B01-DSP-2026-000001');
    expect(csv).toContain('B01-DSP-2026-000002');
    expect(calls.filter((call) => call.path.includes('pageSize=200')).map((call) => call.path)).toHaveLength(2);
  });

  it('destroys part of a lot from Quarantine in front of two witnesses', async () => {
    const calls = fakeApi(
      signedIn(['inventory.dispose', 'costs.view']),
      on('GET', '/quarantine-stock', ok({ lots: [lot(40, 50, 'expired', '2.5000'), lot(41, 10, 'held', '3.0000')] })),
      on('POST', '/disposals', { status: 201, body: disposal }),
      on('GET', `/disposals/${disposal.id}`, ok(disposal)),
    );
    renderApp('/disposals/new');
    const user = userEvent.setup();
    const table = await screen.findByRole('table', { name: 'Stock disposed of' });
    expect(within(table).getByText('Expired')).toHaveClass('text-danger');
    expect(within(table).getByText('Held')).toHaveClass('text-info');

    await user.click(screen.getByRole('button', { name: 'Post the disposal' }));
    expect(screen.getByText('Choose at least one lot from Quarantine.')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Take Amoxil AM40'));
    const quantity = screen.getByLabelText('Quantity of Amoxil AM40');
    expect(quantity).toHaveValue('50');
    await user.clear(quantity);
    await user.type(quantity, '60');
    expect(screen.getByText('A whole number of base units, up to 50')).toBeInTheDocument();
    await user.clear(quantity);
    await user.type(quantity, '30');
    expect(within(table).getByRole('row', { name: /AM40/ })).toHaveTextContent('75.00');

    await user.selectOptions(screen.getByLabelText('Method'), 'incineration');
    await user.type(screen.getByLabelText('Authority reference'), 'EFDA/DSP/123');
    await user.type(screen.getByLabelText('Witness 1: name'), 'Hana Tesfaye');
    await user.type(screen.getByLabelText('Witness 1: role'), 'Pharmacist');
    await user.type(screen.getByLabelText('Witness 2: name'), 'Dawit Alemu');
    await user.type(screen.getByLabelText('Witness 2: role'), 'EFDA inspector');
    expect(screen.queryByRole('button', { name: 'Remove witness 1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Post the disposal' }));

    expect(await screen.findByRole('heading', { name: 'Disposal B01-DSP-2026-000001' })).toBeInTheDocument();
    expect(body(calls, 'POST', '/disposals')).toEqual({
      method: 'incineration',
      methodNote: '',
      disposedOn: null,
      witnesses: [
        { name: 'Hana Tesfaye', role: 'Pharmacist' },
        { name: 'Dawit Alemu', role: 'EFDA inspector' },
      ],
      authorityReference: 'EFDA/DSP/123',
      note: '',
      lines: [{ lotId: uuid(40), locationId: quarantine.id, quantity: 30 }],
    });
    const witnesses = screen.getByRole('table', { name: 'Witnesses' });
    expect(within(witnesses).getByRole('row', { name: /Dawit Alemu/ })).toHaveTextContent('EFDA inspector');
  });

  it('asks how when the method is other, and shows the server objection on its line', async () => {
    const calls = fakeApi(
      signedIn(['inventory.dispose']),
      on('GET', '/quarantine-stock', ok({ lots: [lot(40, 50, 'recalled', null)] })),
      on(
        'POST',
        '/disposals',
        fail(422, 'VALIDATION_FAILED', {
          issues: [
            { path: ['body', 'lines', 0, 'quantity'], message: 'Only 20 base units of this lot are in this location' },
          ],
        }),
      ),
    );
    renderApp('/disposals/new');
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Take Amoxil AM40'));
    expect(screen.queryByRole('columnheader', { name: 'Value' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Method'), 'other');
    await user.click(screen.getByRole('button', { name: 'Add a witness' }));
    for (const n of [1, 2, 3]) {
      await user.type(screen.getByLabelText(`Witness ${n}: name`), `Witness ${n}`);
      await user.type(screen.getByLabelText(`Witness ${n}: role`), 'Staff');
    }
    await user.click(screen.getByRole('button', { name: 'Post the disposal' }));
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.type(screen.getByLabelText('Method details'), 'Returned to the manufacturer for destruction');
    await user.click(screen.getByRole('button', { name: 'Remove witness 3' }));
    await user.click(screen.getByRole('button', { name: 'Post the disposal' }));
    expect(await screen.findByText('Only 20 base units of this lot are in this location')).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity of Amoxil AM40')).toHaveAttribute('aria-invalid', 'true');
    expect((body(calls, 'POST', '/disposals') as { witnesses: unknown[] }).witnesses).toHaveLength(2);
  });

  it('says so when nothing is held in Quarantine', async () => {
    fakeApi(signedIn(['inventory.dispose']), on('GET', '/quarantine-stock', ok({ lots: [] })));
    renderApp('/disposals/new');
    expect(await screen.findByText('Nothing is held in Quarantine.')).toBeInTheDocument();
  });
});
