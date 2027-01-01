import { render, screen, within } from '@testing-library/react';
import { ReportNote } from '../ReportNote.js';
import { Table, Td, Th, TotalRow } from './index.js';

function Report() {
  return (
    <Table caption="Gross profit by product">
      <thead>
        <tr>
          <Th>Product</Th>
          <Th numeric>Gross profit</Th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <Td>Paracetamol 500 mg</Td>
          <Td numeric>1,250.00</Td>
        </tr>
      </tbody>
      <tfoot>
        <TotalRow>
          <Th scope="row">Total</Th>
          <Td numeric>1,250.00</Td>
        </TotalRow>
      </tfoot>
    </Table>
  );
}

describe('Table', () => {
  it('is a table named by its visible heading, with column and row headers', () => {
    render(<Report />);
    const table = screen.getByRole('table', { name: 'Gross profit by product' });
    expect(screen.getByRole('heading', { level: 2, name: 'Gross profit by product' })).toBeInTheDocument();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Product', 'Gross profit']);
    expect(within(table).getByRole('rowheader', { name: 'Total' })).toBeInTheDocument();
  });

  it('can be scrolled with the keyboard when it is wider than the screen', () => {
    render(<Report />);
    const area = screen.getByRole('region', { name: 'Gross profit by product' });
    expect(area).toHaveAttribute('tabindex', '0');
    expect(area).toContainElement(screen.getByRole('table'));
  });

  it('right-aligns numbers with digits of equal width', () => {
    render(<Report />);
    const [, amount] = within(screen.getAllByRole('row')[1]!).getAllByRole('cell');
    expect(amount).toHaveClass('text-right', 'tabular-nums');
    expect(screen.getByRole('columnheader', { name: 'Gross profit' })).toHaveClass('text-right');
  });

  it('rules the totals row off at the top only (a solid border is otherwise drawn on every side)', () => {
    render(<Report />);
    const total = screen.getByRole('rowheader', { name: 'Total' }).closest('tr')!;
    expect(total).toHaveClass('border-0', 'border-t-2', 'border-solid');
  });

  it('takes a name and no heading when the page heading already names it', () => {
    render(
      <Table label="Stock valuation">
        <tbody>
          <tr>
            <Td>Paracetamol 500 mg</Td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Stock valuation' })).toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Stock valuation' })).toHaveAttribute('tabindex', '0');
  });

  it('adds no unnamed scrolling region when it has neither heading nor name', () => {
    render(
      <Table>
        <caption>Near expiry</caption>
        <tbody>
          <tr>
            <Td>Paracetamol 500 mg</Td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(screen.getByRole('table', { name: 'Near expiry' })).toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('takes its name from a heading already on the page', () => {
    render(
      <>
        <h2 id="stock-heading">Stock to take</h2>
        <Table labelledBy="stock-heading">
          <tbody>
            <tr>
              <Td>Amoxil</Td>
            </tr>
          </tbody>
        </Table>
      </>,
    );
    expect(screen.getByRole('table', { name: 'Stock to take' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Stock to take' })).toHaveAttribute('tabindex', '0');
  });

  it('points to the note that explains its figures, so a screen reader reads it with the table', () => {
    render(
      <>
        <Table caption="Payables" describedBy="ageing-note">
          <tbody>
            <tr>
              <Td>Supplier</Td>
            </tr>
          </tbody>
        </Table>
        <ReportNote id="ageing-note">Ageing counts from the invoice date.</ReportNote>
      </>,
    );
    expect(screen.getByRole('table', { name: 'Payables' })).toHaveAccessibleDescription(
      'Ageing counts from the invoice date.',
    );
  });
});
