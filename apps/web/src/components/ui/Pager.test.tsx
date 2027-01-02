import { render as renderBare, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../../i18n/index.js';
import { PAGE_SIZES, Pager, pageSizeOf } from './index.js';

const english = createI18n('en');
const render = (ui: ReactNode) =>
  renderBare(ui, { wrapper: ({ children }) => <I18nextProvider i18n={english}>{children}</I18nextProvider> });

describe('Pager', () => {
  it('says which records are shown and moves a page at a time', async () => {
    const onPage = vi.fn();
    render(<Pager page={2} pageSize={20} total={45} onPage={onPage} />);
    expect(screen.getByRole('status')).toHaveTextContent('21–40 of 45');
    const pages = screen.getByRole('navigation', { name: 'Pages' });
    expect(pages).toHaveClass('print:hidden');
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPage.mock.calls).toEqual([[1], [3]]);
  });

  it('cannot go before the first page or past the last', () => {
    const { rerender } = render(<Pager page={1} pageSize={20} total={45} onPage={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    rerender(<Pager page={3} pageSize={20} total={45} onPage={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('41–45 of 45');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('offers 10, 20, 50 and 100 rows a page, and reports the choice', async () => {
    const onPageSize = vi.fn();
    render(<Pager page={1} pageSize={50} total={45} onPage={vi.fn()} onPageSize={onPageSize} />);
    const size = screen.getByRole('combobox', { name: 'Rows per page' });
    expect(size).toHaveValue('50');
    expect([...size.querySelectorAll('option')].map((option) => option.value)).toEqual(['10', '20', '50', '100']);
    // One page holds them all: no previous or next, but a smaller page can still be chosen.
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await userEvent.selectOptions(size, '10');
    expect(onPageSize).toHaveBeenCalledWith(10);
  });

  it('shows no size choice where the list fits the smallest page, or its size is fixed', () => {
    const { rerender } = render(<Pager page={1} pageSize={50} total={10} onPage={vi.fn()} onPageSize={vi.fn()} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    rerender(<Pager page={1} pageSize={50} total={200} onPage={vi.fn()} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('says an empty list is empty, with no controls', () => {
    render(<Pager page={1} pageSize={50} total={0} onPage={vi.fn()} onPageSize={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('0–0 of 0');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('reads only a size it offers from the address', () => {
    expect(PAGE_SIZES).toEqual([10, 20, 50, 100]);
    expect(pageSizeOf('20', 50)).toBe(20);
    expect(pageSizeOf('200', 50)).toBe(50);
    expect(pageSizeOf('abc', 100)).toBe(100);
    expect(pageSizeOf(null, 50)).toBe(50);
  });

  it('speaks the reader’s language', () => {
    const i18n = createI18n('am');
    renderBare(
      <I18nextProvider i18n={i18n}>
        <Pager page={1} pageSize={10} total={30} onPage={vi.fn()} onPageSize={vi.fn()} />
      </I18nextProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('1–10 ከ30');
    expect(screen.getByRole('combobox', { name: i18n.t('paging.rowsPerPage') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('paging.next') })).toBeInTheDocument();
  });
});
