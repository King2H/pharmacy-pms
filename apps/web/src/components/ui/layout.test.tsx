import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Card, DetailList, FilterBar, PageContainer, PageHeader, SummaryStrip } from './index.js';

describe('page layout', () => {
  it('gives the page one h1, its description, a back link and its actions', () => {
    render(
      <MemoryRouter>
        <PageContainer>
          <PageHeader
            title="Profitability"
            description="Gross margin by product or category, for a period."
            back={{ to: '/reports', label: 'Reports' }}
            actions={<button type="button">Print</button>}
          />
        </PageContainer>
      </MemoryRouter>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Profitability' })).toBeInTheDocument();
    expect(screen.getByText('Gross margin by product or category, for a period.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', '/reports');
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('keeps the actions beside the title when the description is long (they wrapped under it)', () => {
    render(
      <PageHeader
        title="Near expiry"
        description="Stock that expires within the near-expiry thresholds, nearest first."
        actions={<button type="button">Expiry calendar</button>}
      />,
    );
    // A text block sized by its content takes the whole row once its description is longer than the row, and the
    // actions wrap under it. A fixed starting width lets it shrink beside them, and wrap only on a narrow screen.
    expect(screen.getByRole('heading', { level: 1 }).parentElement).toHaveClass('flex-[1_1_8rem]');
  });

  it('names a card by its heading, and keeps outer spacing given to it', () => {
    render(
      <Card title="Gross profit by product" className="mt-6">
        <p>rows</p>
      </Card>,
    );
    const card = screen.getByRole('region', { name: 'Gross profit by product' });
    expect(card).toHaveClass('mt-6');
    expect(screen.getByRole('heading', { level: 2, name: 'Gross profit by product' })).toBeInTheDocument();
  });

  it('leaves an untitled card out of the landmarks', () => {
    render(<Card>plain</Card>);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('groups the filters under a name and shows what is shown', () => {
    render(
      <FilterBar label="Filters" summary="Tahsas 1 – 30, 2019 E.C.">
        <label>
          Month <input />
        </label>
      </FilterBar>,
    );
    expect(screen.getByRole('group', { name: 'Filters' })).toContainElement(
      screen.getByRole('textbox', { name: 'Month' }),
    );
    expect(screen.getByText('Tahsas 1 – 30, 2019 E.C.')).toBeInTheDocument();
  });

  it('lines the fields up by their boxes, or by their labels when asked', () => {
    const { rerender } = render(
      <FilterBar label="Filters">
        <span>Status</span>
      </FilterBar>,
    );
    const grid = () => screen.getByText('Status').parentElement;
    expect(grid()).toHaveClass('items-end');
    rerender(
      <FilterBar label="Filters" align="labels">
        <span>Status</span>
      </FilterBar>,
    );
    expect(grid()).toHaveClass('items-start');
  });

  it('can be the search landmark of a report, and is never printed', () => {
    render(
      <FilterBar label="Report filters" role="search">
        <span>Period</span>
      </FilterBar>,
    );
    expect(screen.getByRole('search', { name: 'Report filters' })).toHaveClass('print:hidden');
  });

  it('adds no unnamed group when the page gives its filters no name', () => {
    render(
      <FilterBar>
        <label>
          Month <input />
        </label>
      </FilterBar>,
    );
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Month' })).toBeInTheDocument();
  });

  it('pairs each key figure with its name', () => {
    render(
      <SummaryStrip
        items={[
          { label: 'Net sales', value: '62.00 ብር' },
          { label: 'Margin', value: '48.4 %' },
        ]}
      />,
    );
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Net sales', 'Margin']);
    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual(['62.00 ብር', '48.4 %']);
  });

  it("lists a document's facts as terms and values, leaving out the rows given as false", () => {
    render(
      <DetailList
        label="Invoice"
        items={[{ label: 'Supplier', value: 'Ethio Pharma Import' }, false, { label: 'Amount', value: 'ETB 600.00' }]}
      />,
    );
    expect(screen.getAllByRole('definition')[0]?.closest('dl')).toHaveAccessibleName('Invoice');
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Supplier', 'Amount']);
    expect(screen.getAllByRole('definition').map((value) => value.textContent)).toEqual([
      'Ethio Pharma Import',
      'ETB 600.00',
    ]);
  });
});
