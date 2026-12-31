import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  EXCEPTION_KINDS,
  type ExceptionDocuments,
  type ExceptionFigure,
  type ExceptionKind,
  type ExceptionsReport,
} from '@pms/shared';
import { fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const figures = (given: Partial<Record<ExceptionKind, ExceptionFigure>> = {}) =>
  Object.fromEntries(
    EXCEPTION_KINDS.map((kind) => [
      kind,
      given[kind] ??
        (kind === 'fefoOverride' || kind === 'referenceOverride'
          ? { count: 0, amount: null }
          : { count: 0, amount: '0.00' }),
    ]),
  ) as Record<ExceptionKind, ExceptionFigure>;

const report = (): ExceptionsReport => ({
  from: '2026-12-10',
  to: '2027-01-08',
  scope: 'branch',
  branch: { id: uuid(1), code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
  voidShareLimit: 5,
  discountShareLimit: null,
  users: [
    {
      user: { id: uuid(2), username: 'almaz', fullName: 'Almaz Bekele' },
      sales: '274.25',
      saleCount: 7,
      figures: figures({
        void: { count: 1, amount: '45.00' },
        discount: { count: 2, amount: '15.75' },
        fefoOverride: { count: 1, amount: null },
      }),
      voidShare: '16.4',
      discountShare: '5.7',
      flags: ['voids'],
    },
    {
      user: { id: uuid(3), username: 'tsion', fullName: 'Tsion Haile' },
      sales: '0.00',
      saleCount: 0,
      figures: figures({ adjustmentAboveLimit: { count: 1, amount: '1200.00' } }),
      voidShare: null,
      discountShare: null,
      flags: [],
    },
  ],
  totals: figures({
    void: { count: 1, amount: '45.00' },
    discount: { count: 2, amount: '15.75' },
    fefoOverride: { count: 1, amount: null },
    adjustmentAboveLimit: { count: 1, amount: '1200.00' },
  }),
});

const signedIn = () => on('GET', '/auth/session', ok(session({ permissions: ['audit.view'] })));

describe('Exceptions by user', () => {
  it('lists each user with their figures, flags and the limits', async () => {
    fakeApi(signedIn(), on('GET', '/reports/exceptions', ok(report())));
    renderApp('/reports/exceptions');
    const table = await screen.findByRole('table', { name: 'What each user did that a manager reviews' });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Almaz Bekele almaz Many voids', 'Tsion Haile tsion', 'Total']);
    const almaz = within(table).getByRole('rowheader', { name: /Almaz/ }).closest('tr')!;
    expect(within(almaz).getByText('Many voids')).toBeInTheDocument();
    expect(almaz).toHaveTextContent('16.4 %');
    expect(
      screen.getByText(
        'A user is flagged when a share of what they rang up is above its limit: voids 5 %, discounts no limit.',
      ),
    ).toBeInTheDocument();
  });

  it('opens a figure on its documents, linked to their pages, with the reason and the approver', async () => {
    const docs: ExceptionDocuments = {
      documents: [
        {
          type: 'sale_void',
          id: uuid(7),
          number: 'B01-VOD-2026-000001',
          businessDate: '2026-12-12',
          branchCode: 'B01',
          amount: '45.00',
          note: 'Rang up twice',
          approvedBy: 'Senior Bekele',
        },
      ],
      total: 1,
    };
    const calls = fakeApi(
      signedIn(),
      on('GET', '/reports/exceptions', ok(report())),
      on('GET', '/reports/exceptions/documents', ok(docs)),
    );
    renderApp('/reports/exceptions');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Voids of Almaz Bekele' }));
    const section = await screen.findByRole('region', { name: 'Voids: Almaz Bekele' });
    expect(await within(section).findByRole('link', { name: 'B01-VOD-2026-000001' })).toHaveAttribute(
      'href',
      `/sales/${uuid(7)}/receipt`,
    );
    expect(within(section).getByRole('row', { name: /B01-VOD/ })).toHaveTextContent('Rang up twice');
    expect(within(section).getByRole('row', { name: /B01-VOD/ })).toHaveTextContent('Senior Bekele');
    expect(calls.find((c) => c.path.startsWith('/reports/exceptions/documents'))?.path).toMatch(
      new RegExp(`userId=${uuid(2)}&kind=void&page=1`),
    );
  });

  it('exports the users to Excel', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:exceptions');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fakeApi(signedIn(), on('GET', '/reports/exceptions', ok(report())));
    renderApp('/reports/exceptions');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Export to Excel' }));
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('exceptions-2026-12-10-2027-01-08-branch.xlsx');
    vi.restoreAllMocks();
  });
});
