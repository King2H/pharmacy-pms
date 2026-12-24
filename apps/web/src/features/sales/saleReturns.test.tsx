import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PaymentMethod, PermissionCode, Sale, SaleReturn } from '@pms/shared';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const method = (n: number, code: string, kind: PaymentMethod['kind'], requiresReference = false): PaymentMethod => ({
  id: uuid(n),
  code,
  nameEn: code === 'CASH' ? 'Cash' : code === 'TELEBIRR' ? 'telebirr' : 'Customer credit',
  nameAm: null,
  kind,
  requiresReference,
  sortOrder: n,
  isActive: true,
});
const cash = method(1, 'CASH', 'cash');
const telebirr = method(2, 'TELEBIRR', 'mobile_money', true);
const credit = method(3, 'CREDIT', 'credit');
const NUMBER = 'B01-SAL-2026-000007';

const line = (lineNo: number, brandName: string, quantity: number, lineTotal: string, returned = 0) => ({
  lineNo,
  product: { id: uuid(20 + lineNo), internalCode: `P00000${lineNo}`, brandName },
  unit: { id: uuid(50 + lineNo), nameEn: 'Strip', nameAm: null, factor: 10 },
  quantity,
  baseQuantity: quantity * 10,
  unitPrice: '45.00',
  taxCategory: 'exempt' as const,
  taxRate: '0.00',
  taxAmount: '0.00',
  discount: '0.00',
  saleDiscount: '0.00',
  lineTotal,
  fefoOverrideReason: null,
  returned,
  lots: [],
  prescriptionItem: null,
});
const sale = (overrides: Partial<Sale> = {}): Sale => ({
  id: uuid(61),
  number: NUMBER,
  businessDate: '2026-12-14',
  shiftId: uuid(41),
  soldBy: { id: uuid(5), name: 'Almaz Bekele' },
  createdAt: '2026-12-14T07:30:00Z',
  discountTotal: '0.00',
  subtotal: '135.00',
  taxTotal: '0.00',
  rounding: '0.00',
  total: '135.00',
  change: '0.00',
  customer: null,
  dispensing: null,
  lateEntry: null,
  voided: null,
  returns: [],
  lines: [line(1, 'Panadol', 2, '90.00'), line(2, 'Amoxil', 1, '45.00')],
  payments: [{ method: cash, amount: '135.00', reference: null, payer: null, tendered: null, change: '0.00' }],
  ...overrides,
});
const made: SaleReturn = {
  id: uuid(71),
  number: 'B01-SRT-2026-000001',
  sale: { id: uuid(61), number: NUMBER },
  businessDate: '2026-12-14',
  shiftId: uuid(42),
  returnedBy: { id: uuid(6), name: 'Abebe Kebede' },
  createdAt: '2026-12-14T09:00:00Z',
  reason: 'Unopened',
  refund: { method: { id: cash.id, code: 'CASH', nameEn: 'Cash', nameAm: null, kind: 'cash' }, reference: null },
  subtotal: '45.00',
  taxTotal: '0.00',
  rounding: '0.00',
  total: '45.00',
  lines: [],
};

const serve = (permissions: PermissionCode[], current: () => Sale, ...extra: Parameters<typeof fakeApi>) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions }))),
    on('GET', `/sales/by-number/${NUMBER}`, () => ok(current())),
    on('GET', '/payment-methods', ok({ paymentMethods: [cash, telebirr, credit] })),
    ...extra,
  );
const posted = (calls: Call[], path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

describe('returns and voids', () => {
  it('finds a sale by its scanned number and takes back part of it to Quarantine, refunded in cash', async () => {
    let current = sale();
    const calls = serve(
      ['pos.return', 'shift.own'],
      () => current,
      on('POST', '/sale-returns', () => {
        current = sale({ lines: [line(1, 'Panadol', 2, '90.00', 1), line(2, 'Amoxil', 1, '45.00')] });
        return { status: 201, body: made };
      }),
    );
    renderApp('/sale-returns');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Sale number'), 'b01-sal-2026-000007{Enter}');
    expect(await screen.findByRole('heading', { name: `Sale ${NUMBER}` })).toBeInTheDocument();
    // No void for one who may only return; no shelf for one who is not a pharmacist.
    expect(screen.queryByRole('button', { name: `Void ${NUMBER}` })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/back on the shelf/)).not.toBeInTheDocument();
    expect(screen.getByText(/only a pharmacist puts it back on the shelf/)).toBeInTheDocument();

    const refund = screen.getByRole('button', { name: 'Take back and refund' });
    await user.click(refund);
    expect(screen.getByText('Enter how many of a line come back.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Quantity of Panadol (Strip) to take back'), '3');
    expect(await screen.findByText('More than can still come back of a line.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Quantity of Panadol (Strip) to take back'));
    await user.type(screen.getByLabelText('Quantity of Panadol (Strip) to take back'), '1');
    await user.type(screen.getByLabelText('Reason'), 'Unopened');
    expect(screen.getByText(/Refund about ETB\s?45\.00/)).toBeInTheDocument();
    // Credit is not a way to refund (yet), so it is not offered.
    expect(within(screen.getByLabelText('Refund by')).queryByText('Customer credit')).not.toBeInTheDocument();
    await user.click(refund);

    expect(await screen.findByText(/Return B01-SRT-2026-000001: refund ETB\s?45\.00 by Cash\./)).toBeInTheDocument();
    const [request] = posted(calls, '/sale-returns');
    expect(request?.body).toEqual({
      idempotencyKey: expect.any(String),
      saleId: uuid(61),
      reason: 'Unopened',
      refund: { methodId: cash.id, reference: null },
      lines: [{ lineNo: 1, quantity: 1, restock: false }],
    });
    await waitFor(() => expect(screen.getAllByRole('row')[1]).toHaveTextContent('Panadol2 Strip1'));
  });

  it('lets a pharmacist put sealed stock back on the shelf, with the reference a method needs', async () => {
    const calls = serve(
      ['pos.return', 'rx.dispense', 'shift.own'],
      () => sale(),
      on('POST', '/sale-returns', (call) =>
        (call.body as { refund: { reference: string | null } }).refund.reference
          ? { status: 201, body: made }
          : fail(400, 'VALIDATION_FAILED'),
      ),
    );
    renderApp(`/sale-returns?sale=${NUMBER}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Quantity of Amoxil (Strip) to take back'), '1');
    await user.click(screen.getByLabelText('Amoxil (Strip) sealed and in date: back on the shelf'));
    await user.type(screen.getByLabelText('Reason'), 'Wrong strength');
    await user.selectOptions(screen.getByLabelText('Refund by'), 'telebirr');
    await user.click(screen.getByRole('button', { name: 'Take back and refund' }));
    expect(posted(calls, '/sale-returns')).toHaveLength(0); // the reference is missing
    await user.type(screen.getByLabelText('Transaction reference'), 'TX123');
    await user.click(screen.getByRole('button', { name: 'Take back and refund' }));
    await screen.findByText(/Return B01-SRT-2026-000001/);
    expect(posted(calls, '/sale-returns')[0]?.body).toMatchObject({
      refund: { methodId: telebirr.id, reference: 'TX123' },
      lines: [{ lineNo: 2, quantity: 1, restock: true }],
    });
  });

  it('asks for an approval to refund by a reference already used (#122)', async () => {
    const calls = serve(
      ['pos.return', 'shift.own'],
      () => sale(),
      on('POST', '/sale-returns', (call) =>
        (call.body as { referenceApproval?: unknown }).referenceApproval
          ? { status: 201, body: made }
          : fail(409, 'PAYMENT_REFERENCE_USED', { reference: 'TX123', document: { type: 'sale', number: NUMBER } }),
      ),
    );
    renderApp(`/sale-returns?sale=${NUMBER}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Quantity of Amoxil (Strip) to take back'), '1');
    await user.type(screen.getByLabelText('Reason'), 'Wrong strength');
    await user.selectOptions(screen.getByLabelText('Refund by'), 'telebirr');
    await user.type(screen.getByLabelText('Transaction reference'), 'TX123');
    await user.click(screen.getByRole('button', { name: 'Take back and refund' }));
    const prompt = await screen.findByRole('group', { name: 'Take a used reference again' });
    expect(prompt).toHaveTextContent(`TX123 was already used by ${NUMBER}`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.type(within(prompt).getByLabelText("Approver's username"), 'owner');
    await user.type(within(prompt).getByLabelText("Approver's PIN"), '1234');
    await user.type(within(prompt).getByLabelText('Why it is approved'), 'Refund on the same transfer');
    await user.click(screen.getByRole('button', { name: 'Take back and refund' }));
    await screen.findByText(/Return B01-SRT-2026-000001/);
    expect(posted(calls, '/sale-returns')[1]?.body).toMatchObject({
      refund: { methodId: telebirr.id, reference: 'TX123' },
      referenceApproval: { username: 'owner', pin: '1234', reason: 'Refund on the same transfer' },
    });
  });

  it('voids a sale with a reason, asking for a second person above the limit', async () => {
    let current = sale();
    const calls = serve(
      ['pos.void'],
      () => current,
      on('POST', `/sales/${uuid(61)}/void`, (call) => {
        if (!(call.body as { approval?: unknown }).approval)
          return fail(403, 'APPROVAL_REQUIRED', { permission: 'pos.void', total: '135.00', limit: '100.00' });
        current = sale({
          voided: {
            number: 'B01-VOD-2026-000001',
            reason: 'Wrong patient',
            voidedAt: '2026-12-14T08:00:00Z',
            voidedBy: { id: uuid(6), name: 'Abebe Kebede' },
          },
        });
        return ok(current);
      }),
    );
    renderApp(`/sale-returns?sale=${NUMBER}`);
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: `Void ${NUMBER}` });
    expect(screen.queryByRole('button', { name: 'Take back and refund' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Why it is voided'), 'Wrong patient');
    await user.click(button);
    expect(await screen.findByText(/A void of ETB\s?135\.00 is above the limit of ETB\s?100\.00/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Approver's username"), 'supervisor');
    await user.type(screen.getByLabelText("Approver's PIN"), '4821');
    await user.type(screen.getByLabelText('Why it is approved'), 'Checked the receipt');
    await user.click(button);
    expect(await screen.findByText(/Voided as B01-VOD-2026-000001 by Abebe Kebede/)).toBeInTheDocument();
    expect(posted(calls, `/sales/${uuid(61)}/void`).map((c) => c.body)).toEqual([
      { reason: 'Wrong patient' },
      {
        reason: 'Wrong patient',
        approval: { username: 'supervisor', pin: '4821', reason: 'Checked the receipt' },
      },
    ]);
    expect(screen.queryByRole('button', { name: `Void ${NUMBER}` })).not.toBeInTheDocument();
  });

  it('says why a sale cannot be voided, and when no sale has the number', async () => {
    serve(
      ['pos.void'],
      () => sale(),
      on(
        'POST',
        `/sales/${uuid(61)}/void`,
        fail(409, 'SALE_NOT_VOIDABLE', {
          reason: 'shift_closed',
        }),
      ),
    );
    renderApp(`/sale-returns?sale=${NUMBER}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Why it is voided'), 'Too late');
    await user.click(screen.getByRole('button', { name: `Void ${NUMBER}` }));
    expect(await screen.findByText('Its shift is closed: take it back as a return.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Sale number'));
    await user.type(screen.getByLabelText('Sale number'), 'B01-SAL-2026-999999{Enter}');
    expect(await screen.findByText('No sale B01-SAL-2026-999999 at this branch.')).toBeInTheDocument();
  });
});
