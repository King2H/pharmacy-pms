import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Product, ProductTaxCategories } from '@pms/shared';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const amoxil: Product = {
  id: uuid(20),
  internalCode: 'P000001',
  brandName: 'Amoxil',
  generic: null,
  strengthValue: '500',
  strengthUnit: 'mg',
  strengthText: null,
  dosageForm: null,
  route: null,
  category: { id: uuid(1), code: 'medicine', nameEn: 'Medicine', nameAm: 'መድኃኒት' },
  therapeuticClass: null,
  manufacturer: null,
  country: null,
  storageCondition: null,
  productClass: 'rx',
  controlledSchedule: null,
  taxCategory: 'standard',
  efdaRegNo: null,
  isActive: true,
};

const base = `/products/${amoxil.id}`;

describe('Product tax category', () => {
  const categories: ProductTaxCategories = {
    today: '2026-05-01',
    category: 'standard',
    changes: [
      {
        id: uuid(21),
        category: 'exempt',
        effectiveFrom: '2026-06-01',
        status: 'scheduled',
        reason: 'Listed as exempt',
        createdBy: 'Abebe Kebede',
        createdAt: '2026-04-20T08:00:00.000Z',
      },
      {
        id: uuid(22),
        category: 'standard',
        effectiveFrom: '2000-01-01',
        status: 'in_force',
        reason: null,
        createdBy: null,
        createdAt: '2026-01-01T08:00:00.000Z',
      },
    ],
  };

  it('schedules a change with a reason from tomorrow at the earliest', async () => {
    const calls = fakeApi(
      on('GET', '/auth/session', ok(session({ permissions: ['catalog.manage'] }))),
      on('GET', base, ok(amoxil)),
      on('GET', `${base}/units`, ok([])),
      on('GET', `${base}/prices`, ok({ prices: [], markupCapPercent: null })),
      on('GET', `${base}/stock-level`, ok({ branchId: uuid(99), level: null })),
      on('GET', `${base}/stock`, ok({ productId: amoxil.id, onHand: 0, sellable: 0, lots: [] })),
      on('GET', `/products/${amoxil.id}/tax-categories`, ok(categories)),
      on('POST', `/products/${amoxil.id}/tax-categories`, fail(422, 'TAX_CHANGE_DATE', { earliest: '2026-05-02' })),
    );
    renderApp(base);
    const user = userEvent.setup();
    expect(await screen.findByText('Listed as exempt')).toBeInTheDocument();
    expect(screen.getByText('From the start')).toBeInTheDocument();
    const section = screen.getByRole('region', { name: 'Tax category' });
    expect(within(section).getAllByRole('button', { name: 'Withdraw' })).toHaveLength(1);
    const form = within(section).getByRole('form', { name: 'Change the tax category' });
    await user.selectOptions(within(form).getByLabelText('Tax category'), 'Zero-rated');
    await user.click(within(form).getByRole('button', { name: 'Schedule the change' }));
    expect(within(form).getByLabelText('Reason')).toHaveAttribute('aria-invalid', 'true');
    await user.type(within(form).getByLabelText('Reason'), 'Ministry list');
    await user.click(within(form).getByRole('button', { name: 'Schedule the change' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('A change starts tomorrow at the earliest.');
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      category: 'zero_rated',
      effectiveFrom: '2026-05-02',
      reason: 'Ministry list',
    });
  });
});
