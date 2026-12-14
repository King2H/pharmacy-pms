import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { vi } from 'vitest';
import { createI18n } from '../i18n/index.js';
import { SearchPicker } from './SearchPicker.js';

interface Drug {
  id: string;
  code: string;
  name: string;
}

const drugs: Drug[] = Array.from({ length: 12 }, (_, i) => ({
  id: `d${i + 1}`,
  code: `C${String(i + 1).padStart(2, '0')}`,
  name: i === 0 ? 'Paracetamol' : `Amoxicillin ${i + 1}`,
}));

/** As the server: every word in the name or code, at most `limit`. */
const search = vi.fn(async (text: string, limit: number) =>
  drugs
    .filter((drug) =>
      text
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((word) => `${drug.name} ${drug.code}`.toLowerCase().includes(word)),
    )
    .slice(0, limit),
);

function Harness({ initial = null, clearable = false }: { initial?: Drug | null; clearable?: boolean }) {
  const [value, setValue] = useState<Drug | null>(initial);
  return (
    <>
      <SearchPicker
        label="Medicine"
        value={value}
        onChange={setValue}
        queryKey={['drugs']}
        search={search}
        itemKey={(drug) => drug.id}
        itemLabel={(drug) => drug.name}
        itemDetail={(drug) => drug.code}
        clearable={clearable}
      />
      <output aria-label="chosen">{value?.id ?? 'none'}</output>
    </>
  );
}

function renderPicker(props: Parameters<typeof Harness>[0] = {}) {
  search.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n('en')}>
        <Harness {...props} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const box = () => screen.getByRole('combobox', { name: 'Medicine' });
const chosen = () => screen.getByLabelText('chosen').textContent;

describe('SearchPicker', () => {
  it('asks the server for the words typed, a page at a time, and takes a result by click', async () => {
    renderPicker();
    const user = userEvent.setup();
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(search).not.toHaveBeenCalled();
    await user.type(box(), 'para');
    await user.click(await screen.findByRole('option', { name: 'Paracetamol C01' }));
    expect(chosen()).toBe('d1');
    expect(box()).toHaveValue('Paracetamol');
    // Only the words typed are searched, never each letter on the way, and one more than shown is asked for.
    expect(search.mock.calls.map(([text, limit]) => [text, limit])).toEqual([['para', 9]]);
  });

  it('finds by part of the code too, and says when nothing matches', async () => {
    renderPicker();
    const user = userEvent.setup();
    await user.type(box(), 'c05');
    expect(await screen.findByRole('option', { name: 'Amoxicillin 5 C05' })).toBeInTheDocument();
    await user.clear(box());
    await user.type(box(), 'insulin');
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('shows one page and says there are more, to type more', async () => {
    renderPicker();
    const user = userEvent.setup();
    await user.type(box(), 'amox');
    await screen.findByRole('option', { name: 'Amoxicillin 2 C02' });
    expect(screen.getAllByRole('option')).toHaveLength(8);
    expect(screen.getByText('More match: type more to narrow them.')).toBeInTheDocument();
  });

  it('works by keyboard: ↓ opens the first page, ↓ ↑ move, Enter takes, Escape puts the box back', async () => {
    renderPicker({ initial: drugs[0] });
    const user = userEvent.setup();
    await user.click(box());
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('option', { name: 'Paracetamol C01' });
    expect(search).toHaveBeenLastCalledWith('', 9, expect.anything());
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(screen.getByRole('option', { name: 'Amoxicillin 2 C02' })).toHaveAttribute('aria-selected', 'true');
    expect(box()).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1]?.id);
    await user.keyboard('{Enter}');
    expect(chosen()).toBe('d2');
    expect(box()).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Control>}a{/Control}xyz');
    expect(box()).toHaveValue('xyz');
    await user.keyboard('{Escape}');
    expect(box()).toHaveValue('Amoxicillin 2');
    expect(chosen()).toBe('d2');
  });

  it('takes nothing on Enter before the results of the words typed have come', async () => {
    renderPicker();
    const user = userEvent.setup();
    await user.type(box(), 'para{Enter}');
    expect(chosen()).toBe('none');
  });

  it('can be cleared when the choice is optional', async () => {
    renderPicker({ initial: drugs[0], clearable: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Clear Medicine' }));
    expect(chosen()).toBe('none');
    expect(box()).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Clear Medicine' })).not.toBeInTheDocument();
  });
});
