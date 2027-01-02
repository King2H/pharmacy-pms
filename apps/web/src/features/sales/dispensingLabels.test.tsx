import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DispensingLabelSheet } from '@pms/shared';
import { afterEach, beforeEach, vi } from 'vitest';
import { fail, fakeApi, ok, on, session, type Call } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `0190a6a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const sheet = (overrides: Partial<DispensingLabelSheet> = {}): DispensingLabelSheet => ({
  document: { type: 'sale', id: uuid(61), number: 'B01-SAL-2026-000007' },
  date: '2026-12-14',
  pharmacy: { nameEn: 'Abebe Pharmacy', nameAm: 'አበበ ፋርማሲ', licenceNo: null },
  branch: { nameEn: 'Bole', nameAm: 'ቦሌ', address: 'Bole Road', phone: '0911000000' },
  patient: { id: uuid(71), code: 'P000007', fullName: 'Almaz Kebede' },
  prescription: { id: uuid(70), number: 'B01-RX-2026-000003', prescriber: 'Dr. Dawit Haile' },
  pharmacist: { id: uuid(73), name: 'Pharmacist Hana' },
  labels: [
    {
      lineNo: 1,
      product: {
        id: uuid(20),
        internalCode: 'P000002',
        brandName: 'Amoxil',
        strength: '500 mg',
        genericName: 'Amoxicillin',
        productClass: 'rx',
      },
      quantity: 21,
      unit: { nameEn: 'Capsule', nameAm: 'ካፕሱል' },
      baseQuantity: 21,
      dose: '1 capsule',
      frequency: 'TID',
      frequencyText: { en: 'three times a day', am: 'በቀን ሦስት ጊዜ' },
      duration: '7 days',
      route: { nameEn: 'Oral', nameAm: 'በአፍ' },
      instructions: 'After food',
      storage: null,
      batches: [{ batchNo: 'AMO1', expiryDate: '2028-03-31', expiryPrecision: 'month' }],
    },
    {
      lineNo: 3,
      product: {
        id: uuid(21),
        internalCode: 'P000003',
        brandName: 'Brufen',
        strength: '400 mg',
        genericName: 'Ibuprofen',
        productClass: 'rx',
      },
      quantity: 10,
      unit: { nameEn: 'Tablet', nameAm: null },
      baseQuantity: 10,
      dose: '1 tablet',
      frequency: 'as needed for pain',
      frequencyText: null,
      duration: null,
      route: null,
      instructions: null,
      storage: null,
      batches: [],
    },
  ],
  prints: 0,
  ...overrides,
});

const path = `/sales/${uuid(61)}/labels`;
const prints = (calls: Call[], at = path) =>
  calls.filter((c) => c.method === 'POST' && c.path === `${at}/prints`).map((c) => c.body);
let print: ReturnType<typeof vi.fn>;
beforeEach(() => {
  print = vi.fn();
  vi.stubGlobal('print', print);
});
afterEach(() => vi.unstubAllGlobals());

describe('dispensing labels (#115)', () => {
  it('prints each label with its captions and directions in English and Amharic', async () => {
    let current = sheet();
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['pos.sell', 'shift.own'] }))),
      on('GET', path, () => ok(current)),
      on('POST', `${path}/prints`, () => {
        current = sheet({ prints: 1 });
        return ok({ printNo: 1, reprint: false });
      }),
    );
    renderApp(path);
    const amoxil = await screen.findByRole('region', { name: 'Label for Amoxil' });
    for (const text of [
      'Abebe Pharmacy · አበበ ፋርማሲ',
      'Almaz Kebede',
      'Amoxil 500 mg',
      'Dose · መጠን',
      'TID: three times a day · በቀን ሦስት ጊዜ',
      'Oral · በአፍ',
      'After food',
      'AMO1',
      'Keep out of the reach of children · ከልጆች እጅ በማይደርስበት ቦታ ያስቀምጡ',
    ]) {
      expect(within(amoxil).getByText(text, { exact: false })).toBeInTheDocument();
    }
    const brufen = screen.getByRole('region', { name: 'Label for Brufen' });
    // The prescriber's own words when no abbreviation is known; no empty rows.
    expect(within(brufen).getByText('as needed for pain')).toBeInTheDocument();
    expect(within(brufen).queryByText(/Batch/)).not.toBeInTheDocument();
    expect(screen.getByText('Not printed yet.')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Brufen' }));
    expect(brufen).toHaveClass('print:hidden');
    await user.click(screen.getByRole('button', { name: 'Print 1 label' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(prints(calls)).toEqual([{ lineNos: [1] }]);
    expect(await screen.findByText('Printed once; printing again is recorded as a reprint.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprint 1 label' })).toBeInTheDocument();
  });

  it('reprints from the order, back to the order', async () => {
    const order = `/dispensing-orders/${uuid(90)}/labels`;
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['rx.dispense'] }))),
      on(
        'GET',
        order,
        ok(sheet({ document: { type: 'dispensing_order', id: uuid(90), number: 'B01-DO-2026-000001' }, prints: 2 })),
      ),
      on('POST', `${order}/prints`, ok({ printNo: 3, reprint: true })),
    );
    renderApp(order);
    expect(await screen.findByRole('link', { name: 'Back to the order' })).toHaveAttribute(
      'href',
      `/dispensing-orders/${uuid(90)}`,
    );
    expect(screen.getByText('Printed 2 times; printing again is recorded as a reprint.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reprint 2 labels' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(prints(calls, order)).toEqual([{ lineNos: [1, 3] }]);
  });

  it('says why there are no labels', async () => {
    fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['pos.sell'] }))),
      on('GET', path, fail(409, 'LABELS_UNAVAILABLE', { reason: 'voided' })),
    );
    renderApp(path);
    expect(await screen.findByText(/No labels to print: the sale was voided/)).toBeInTheDocument();
  });
});
