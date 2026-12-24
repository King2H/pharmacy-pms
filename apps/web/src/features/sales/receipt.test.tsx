import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Receipt } from '@pms/shared';
import { afterEach, beforeEach, vi } from 'vitest';
import { fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const receipt = (overrides: Partial<Receipt> = {}): Receipt => ({
  sale: {
    id: uuid(61),
    number: 'B01-SAL-2026-000007',
    businessDate: '2026-12-14',
    shiftId: uuid(41),
    soldBy: { id: uuid(5), name: 'Almaz Bekele' },
    createdAt: '2026-12-14T07:30:00Z',
    discountTotal: '2.40',
    subtotal: '45.60',
    taxTotal: '0.00',
    rounding: '-0.10',
    total: '45.50',
    change: '4.50',
    customer: null,
    dispensing: null,
    lateEntry: null,
    voided: null,
    returns: [],
    lines: [
      {
        lineNo: 1,
        product: { id: uuid(20), internalCode: 'P000001', brandName: 'Panadol' },
        unit: { id: uuid(52), nameEn: 'Strip', nameAm: 'ስትሪፕ', factor: 10 },
        quantity: 2,
        baseQuantity: 20,
        unitPrice: '24.00',
        taxCategory: 'exempt',
        taxRate: '0.00',
        taxAmount: '0.00',
        discount: '2.40',
        saleDiscount: '0.00',
        lineTotal: '45.60',
        fefoOverrideReason: null,
        returned: 0,
        lots: [],
        prescriptionItem: null,
      },
    ],
    payments: [
      {
        method: { id: uuid(1), code: 'CASH', nameEn: 'Cash', nameAm: 'ጥሬ ገንዘብ', kind: 'cash' },
        amount: '45.50',
        reference: null,
        payer: null,
        tendered: '50.00',
        change: '4.50',
      },
    ],
  },
  pharmacy: { nameEn: 'Abebe Pharmacy', nameAm: 'አበበ ፋርማሲ', tin: '0012345678', licenceNo: null, vatRegistered: false },
  branch: { nameEn: 'Bole', nameAm: 'ቦሌ', address: 'Bole Road', phone: '0911000000' },
  issuer: 'internal',
  fiscalNumber: null,
  fiscalQr: null,
  issuedAt: '2026-12-14T07:30:00Z',
  prints: 0,
  width: '80',
  language: 'en',
  ...overrides,
});

const path = `/sales/${uuid(61)}/receipt`;
const prints = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path === `${path}/prints`);
let print: ReturnType<typeof vi.fn>;
beforeEach(() => {
  print = vi.fn();
  vi.stubGlobal('print', print);
});
afterEach(() => vi.unstubAllGlobals());

const serve = (current: () => Receipt, copy: boolean, permissions: string[] = ['pos.sell', 'shift.own']) =>
  fakeApi(
    on('GET', '/auth/session', ok(session({ permissions: permissions as never }))),
    on('GET', path, () => ok(current())),
    on('POST', `${path}/prints`, () => ok({ printNo: copy ? 2 : 1, copy })),
  );

describe('the receipt', () => {
  it('shows what it prints, labelled internal, and prints the original at the chosen width and language', async () => {
    const calls = serve(() => receipt(), false);
    renderApp(path);
    const printed = await screen.findByRole('region', { name: 'Receipt' });
    expect(printed).toHaveClass('receipt-80');
    for (const text of [
      'Abebe Pharmacy',
      'TIN 0012345678',
      'Internal receipt: not a tax receipt',
      'Receipt B01-SAL-2026-000007',
      'Served by Almaz Bekele',
      '2 Strip × ETB 24.00',
      'Discount ETB -2.40',
    ]) {
      expect(within(printed).getByText(text, { exact: false })).toBeInTheDocument();
    }
    expect(within(printed).getByRole('img', { name: 'Code 128 B01-SAL-2026-000007' })).toBeInTheDocument();
    expect(within(printed).queryByText('COPY')).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('58 mm'));
    await user.click(screen.getByLabelText('Amharic'));
    const amharic = screen.getByRole('region', { name: 'ደረሰኝ' });
    expect(amharic).toHaveClass('receipt-58');
    expect(within(amharic).getByText('የውስጥ ደረሰኝ፦ የግብር ደረሰኝ አይደለም')).toBeInTheDocument();
    expect(within(amharic).getByText('አበበ ፋርማሲ')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(prints(calls).map((c) => c.body)).toEqual([{ width: '58', language: 'am' }]);
  });

  it('prints COPY on every print after the first', async () => {
    let current = receipt({ prints: 1 });
    serve(() => current, true);
    renderApp(path);
    expect(await screen.findByText('Printed once: printing again makes a COPY.')).toBeInTheDocument();
    current = receipt({ prints: 2 });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Print a copy' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(within(screen.getByRole('region', { name: 'Receipt' })).getByText('COPY')).toBeInTheDocument();
  });

  it('links to the dispensing labels of a sale that dispensed a prescription (#115)', async () => {
    const dispensed = receipt();
    dispensed.sale.dispensing = {
      prescription: { id: uuid(70), number: 'B01-RX-2026-000003', kind: 'normal', serialNumber: null },
      patient: { id: uuid(71), code: 'P000007', fullName: 'Almaz Kebede' },
      prescriber: { id: uuid(72), fullName: 'Dr. Dawit Haile', licenceNumber: null },
      verifiedBy: { id: uuid(73), name: 'Pharmacist Hana' },
      allergyCheck: null,
    };
    serve(() => dispensed, false);
    const { unmount } = renderApp(path);
    expect(await screen.findByRole('link', { name: 'Dispensing labels' })).toHaveAttribute(
      'href',
      `/sales/${uuid(61)}/labels`,
    );
    unmount();

    serve(() => receipt(), false);
    renderApp(path);
    await screen.findByRole('region', { name: 'Receipt' });
    expect(screen.queryByRole('link', { name: 'Dispensing labels' })).not.toBeInTheDocument();
  });

  it('links to where the sale came from only for those who trace batches (#140)', async () => {
    serve(() => receipt(), false, ['pos.sell', 'batches.block']);
    const { unmount } = renderApp(path);
    expect(await screen.findByRole('link', { name: 'Trace batches' })).toHaveAttribute(
      'href',
      `/sales/${uuid(61)}/trace`,
    );
    unmount();

    serve(() => receipt(), false);
    renderApp(path);
    await screen.findByRole('region', { name: 'Receipt' });
    expect(screen.queryByRole('link', { name: 'Trace batches' })).not.toBeInTheDocument();
  });

  it('marks a voided sale on every print', async () => {
    const voided = receipt();
    voided.sale.voided = {
      number: 'B01-VOD-2026-000001',
      reason: 'Wrong product',
      voidedAt: '2026-12-14T08:00:00Z',
      voidedBy: { id: uuid(6), name: 'Abebe Kebede' },
    };
    serve(() => voided, false);
    renderApp(path);
    const printed = await screen.findByRole('region', { name: 'Receipt' });
    expect(within(printed).getByText('VOIDED B01-VOD-2026-000001')).toBeInTheDocument();
  });

  it('prints at once when opened to print, as F9 at the counter does', async () => {
    const calls = serve(() => receipt(), false);
    renderApp(`${path}?print=1`);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(prints(calls)).toHaveLength(1);
    expect(prints(calls)[0]?.body).toEqual({ width: '80', language: 'en' });
  });
});
