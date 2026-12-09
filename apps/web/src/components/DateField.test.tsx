import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createI18n, type Language } from '../i18n/index.js';
import type { CalendarPreference } from '../lib/dates.js';
import { DateField } from './DateField.js';
import { DateText } from './DateText.js';
import { SignedInContext } from '../features/auth/queries.js';
import { session } from '../tests/fakeApi.js';

function Harness({ initial, calendar }: { initial: string | null; calendar: CalendarPreference }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <DateField label="Expiry" value={value} onChange={setValue} calendar={calendar} />
      <output aria-label="value">{value ?? 'none'}</output>
    </>
  );
}

function renderField(initial: string | null, calendar: CalendarPreference, language: Language = 'en') {
  return render(
    <I18nextProvider i18n={createI18n(language)}>
      <Harness initial={initial} calendar={calendar} />
    </I18nextProvider>,
  );
}

const value = () => screen.getByLabelText('value').textContent;

describe('DateField', () => {
  it('shows an ISO date in the Ethiopian calendar: 13 months, the date as Ethiopians write it', () => {
    renderField('2026-09-11', 'ethiopian'); // Meskerem 1, 2019 (Enkutatash)
    expect(screen.getByLabelText('Day')).toHaveValue('1');
    expect(screen.getByLabelText('Year')).toHaveValue('2019');
    const month = screen.getByLabelText('Month');
    expect(
      within(month)
        .getAllByRole('option')
        .filter((o) => o.textContent),
    ).toHaveLength(13);
    expect(month).toHaveDisplayValue('Meskerem');
  });

  it('answers the ISO date of what is typed in the Ethiopian calendar', async () => {
    renderField(null, 'ethiopian');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Day'), '7');
    await user.selectOptions(screen.getByLabelText('Month'), 'Tir');
    expect(value()).toBe('none'); // no year yet
    await user.type(screen.getByLabelText('Year'), '2018');
    expect(value()).toBe('2026-01-15'); // Tir 7, 2018 (Timket eve is Tir 10)
  });

  it('allows Pagume 6 only in a leap year', async () => {
    renderField(null, 'ethiopian');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Day'), '6');
    await user.selectOptions(screen.getByLabelText('Month'), 'Pagume');
    await user.type(screen.getByLabelText('Year'), '2015');
    expect(value()).toBe('2023-09-11');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Year'));
    await user.type(screen.getByLabelText('Year'), '2016');
    expect(value()).toBe('none');
    expect(screen.getByRole('alert')).toHaveTextContent('Not a valid date.');
  });

  it('works in the Gregorian calendar for a user who chose it', async () => {
    renderField('2024-02-29', 'gregorian');
    expect(screen.getByLabelText('Month')).toHaveDisplayValue('February');
    expect(
      within(screen.getByLabelText('Month'))
        .getAllByRole('option')
        .filter((o) => o.textContent),
    ).toHaveLength(12);
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText('Year'));
    await user.type(screen.getByLabelText('Year'), '2025');
    expect(value()).toBe('none');
    expect(screen.getByRole('alert')).toHaveTextContent('Not a valid date.');
  });

  it('fills in today with one key press', async () => {
    renderField(null, 'ethiopian');
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Today' }).focus();
    await user.keyboard('{Enter}');
    expect(value()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('names the months in Amharic for an Amharic user', () => {
    renderField('2026-09-11', 'ethiopian', 'am');
    expect(screen.getByRole('group', { name: 'Expiry' })).toBeInTheDocument();
    expect(screen.getByLabelText('ወር')).toHaveDisplayValue('መስከረም');
  });
});

describe('DateText', () => {
  it('shows a date in the Ethiopian calendar before sign-in, keeping the ISO date for machines', () => {
    render(
      <I18nextProvider i18n={createI18n('en')}>
        <DateText value="2026-09-11" />
      </I18nextProvider>,
    );
    const time = screen.getByText(/2019/);
    expect(time).toHaveAttribute('dateTime', '2026-09-11');
    expect(time).toHaveTextContent(/Meskerem/);
  });

  it("follows the signed-in user's calendar", () => {
    render(
      <I18nextProvider i18n={createI18n('en')}>
        <SignedInContext value={session({ user: { calendar: 'gregorian' } })}>
          <DateText value="2026-09-11" />
        </SignedInContext>
      </I18nextProvider>,
    );
    expect(screen.getByText('11 September 2026')).toHaveAttribute('dateTime', '2026-09-11');
  });
});
