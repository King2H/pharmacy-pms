import { render, screen, within } from '@testing-library/react';
import { DocumentDetails, DocumentHeader, DocumentTable, DocumentTd, DocumentTh } from './PrintedDocument.js';

describe('printed documents', () => {
  it('gives the document its title and actions, and lists its details in pairs', () => {
    render(
      <article aria-labelledby="page-title">
        <DocumentHeader id="page-title" title="Business day" actions={<button type="button">Print</button>} />
        <DocumentDetails
          items={[{ label: 'Sales', value: '3: ETB 73.60' }, false, { label: 'Voids', value: '1: ETB 20.60' }]}
        />
      </article>,
    );
    expect(screen.getByRole('article', { name: 'Business day' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Sales', 'Voids']);
    expect(screen.getByText('Sales').nextSibling).toHaveTextContent('3: ETB 73.60');
  });

  it('makes a named table a region that the keyboard can reach, but not twice inside its own section', () => {
    render(
      <>
        <h2 id="methods">By payment method</h2>
        <DocumentTable labelledBy="methods">
          <tbody>
            <tr>
              <DocumentTh scope="row">Cash</DocumentTh>
              <DocumentTd numeric>ETB 53.60</DocumentTd>
            </tr>
          </tbody>
        </DocumentTable>
        <section aria-labelledby="product">
          <h2 id="product">MST 10 mg</h2>
          <DocumentTable labelledBy="product" inRegion>
            <tbody>
              <tr>
                <DocumentTd>In</DocumentTd>
              </tr>
            </tbody>
          </DocumentTable>
        </section>
      </>,
    );
    const methods = screen.getByRole('region', { name: 'By payment method' });
    expect(methods).toHaveAttribute('tabindex', '0');
    expect(within(methods).getByRole('table', { name: 'By payment method' })).toBeInTheDocument();
    expect(within(methods).getByRole('rowheader', { name: 'Cash' })).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: 'MST 10 mg' })).toHaveLength(1);
    expect(screen.getByRole('table', { name: 'MST 10 mg' })).toBeInTheDocument();
  });
});
