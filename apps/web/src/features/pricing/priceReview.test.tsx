import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PriceReviewItem, PriceReviewResponse } from '@pms/shared';
import { fail, fakeApi, ok, on, session } from '../../tests/fakeApi.js';
import { renderApp } from '../../tests/renderApp.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const signedIn = (permissions: string[]) =>
  on('GET', '/auth/session', ok(session({ permissions: permissions as never })));

const item: PriceReviewItem = {
  productId: uuid(20),
  internalCode: 'P000001',
  brandName: 'Amoxil 500',
  baseUnitCost: '6.2000',
  previousBaseUnitCost: '5.0000',
  changePercent: '24.00',
  costReceivedAt: '2026-12-10T08:00:00.000Z',
  reasons: ['cost_changed', 'below_cost'],
  units: [
    {
      unitId: uuid(30),
      nameEn: 'Capsule',
      nameAm: null,
      factor: 1,
      cost: '6.20',
      price: '6.00',
      markupPercent: '-3.23',
      belowCost: true,
      aboveCap: false,
      maxPrice: null,
    },
    {
      unitId: uuid(31),
      nameEn: 'Box',
      nameAm: null,
      factor: 100,
      cost: '620.00',
      price: null,
      markupPercent: null,
      belowCost: false,
      aboveCap: false,
      maxPrice: null,
    },
  ],
};
const listed: PriceReviewResponse = { thresholdPercent: 5, items: [item] };

describe('Price review', () => {
  it('lists products whose new cost no longer fits their prices, and keeps them against that cost', async () => {
    const calls = fakeApi(
      signedIn(['prices.change']),
      on('GET', '/price-reviews', ok(listed)),
      on('POST', `/products/${item.productId}/price-review`, { status: 204, body: undefined }),
    );
    renderApp('/price-review');
    const article = within(await screen.findByRole('article', { name: /Amoxil 500/ }));
    expect(article.getByText(/Cost per base unit ETB 6.2000, was ETB 5.0000 \(24.00 %\)/)).toBeInTheDocument();
    const reasons = within(article.getByRole('list', { name: 'Why' }));
    expect(reasons.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Cost changed', 'Below cost']);
    const capsule = article.getByRole('rowheader', { name: 'Capsule' }).closest('tr') as HTMLElement;
    expect(within(capsule).getByText('-3.23 %')).toBeInTheDocument();
    expect(within(capsule).getByText('Below cost')).toBeInTheDocument();
    const boxRow = article.getByRole('rowheader', { name: 'Box' }).closest('tr') as HTMLElement;
    expect(within(boxRow).getByText('Not set')).toBeInTheDocument();
    expect(article.getByRole('link', { name: 'Set prices' })).toHaveAttribute(
      'href',
      `/products/${item.productId}#prices-title`,
    );

    await userEvent.setup().click(article.getByRole('button', { name: 'Keep prices' }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ baseUnitCost: '6.2000' }));
  });

  it('says when a newer cost arrived before the prices were kept', async () => {
    fakeApi(
      signedIn(['prices.change']),
      on('GET', '/price-reviews', ok(listed)),
      on('POST', `/products/${item.productId}/price-review`, fail(409, 'COST_CHANGED', { baseUnitCost: '7.0000' })),
    );
    renderApp('/price-review');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Keep prices' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A newer cost has arrived.');
  });

  it('says when there is nothing to review, and is for prices.change only', async () => {
    fakeApi(signedIn(['prices.change']), on('GET', '/price-reviews', ok({ thresholdPercent: 5, items: [] })));
    renderApp('/price-review');
    expect(await screen.findByText('Nothing to review: every price fits its latest cost.')).toBeInTheDocument();
  });

  it('keeps others out', async () => {
    fakeApi(signedIn(['costs.view']));
    renderApp('/price-review');
    expect(await screen.findByText('You do not have permission to open this page.')).toBeInTheDocument();
  });
});

describe('Selling prices against the latest cost', () => {
  it('shows the cost and the markup of each current price to those who see costs', async () => {
    const base = `/products/${item.productId}`;
    fakeApi(
      signedIn(['costs.view']),
      on(
        'GET',
        base,
        ok({ id: item.productId, internalCode: 'P000001', brandName: 'Amoxil 500', generic: null, isActive: true }),
      ),
      on(
        'GET',
        `${base}/units`,
        ok(
          item.units.map((u) => ({
            id: u.unitId,
            nameEn: u.nameEn,
            nameAm: null,
            factor: u.factor,
            isSellable: true,
            isPurchasable: true,
            isActive: true,
            barcodes: [],
          })),
        ),
      ),
      on(
        'GET',
        `${base}/prices`,
        ok({
          prices: [
            {
              id: uuid(40),
              unitId: uuid(30),
              price: '6.00',
              effectiveFrom: '2026-12-01T09:00:00.000Z',
              status: 'current',
              setBy: null,
              setAt: '2026-12-01T09:00:00.000Z',
              cancelledBy: null,
              cancelledAt: null,
            },
            {
              id: uuid(41),
              unitId: uuid(31),
              price: '700.00',
              effectiveFrom: '2026-12-01T09:00:00.000Z',
              status: 'current',
              setBy: null,
              setAt: '2026-12-01T09:00:00.000Z',
              cancelledBy: null,
              cancelledAt: null,
            },
          ],
          markupCapPercent: null,
        }),
      ),
      on(
        'GET',
        `${base}/cost`,
        ok({ baseUnitCost: '6.2000', previousBaseUnitCost: '5.0000', changePercent: '24.00', receivedAt: null }),
      ),
    );
    renderApp(base);
    const prices = within(await screen.findByRole('region', { name: 'Selling prices' }));
    expect(await prices.findByText('Latest cost: ETB 6.2000 per Capsule.')).toBeInTheDocument();
    const capsule = prices.getByRole('rowheader', { name: 'Capsule' }).closest('tr') as HTMLElement;
    expect(within(capsule).getByText(/-3.23 %/)).toBeInTheDocument();
    expect(within(capsule).getByText('Below cost.')).toBeInTheDocument();
    const boxRow = prices.getByRole('rowheader', { name: 'Box' }).closest('tr') as HTMLElement;
    expect(within(boxRow).getByText('12.90 %')).toBeInTheDocument();
  });
});
