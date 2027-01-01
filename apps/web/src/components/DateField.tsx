import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Language } from '../i18n/index.js';
import { fromParts, monthNames, toParts, today, type CalendarPreference } from '../lib/dates.js';
import { control, fieldError, fieldLabel, focusRing } from './ui/styles.js';
import { useCalendar } from './useCalendar.js';

interface Parts {
  day: string;
  month: string;
  year: string;
}

function partsOf(value: string | null, calendar: CalendarPreference): Parts {
  if (!value) return { day: '', month: '', year: '' };
  const { day, month, year } = toParts(value, calendar);
  return { day: String(day), month: String(month), year: String(year) };
}

/**
 * A date picker in the user's calendar (Ethiopian: 13 months, Pagume of 5 or 6 days): day, month and year,
 * typed or chosen with the keyboard. Answers an ISO date (`YYYY-MM-DD`, what the API takes), or null while the
 * date is incomplete or does not exist.
 */
export function DateField({
  label,
  value,
  onChange,
  calendar: forced,
}: {
  label: string;
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Overrides the user's calendar (tests, or a field that must be in one calendar). */
  calendar?: CalendarPreference;
}) {
  const { t, i18n } = useTranslation();
  const preferred = useCalendar();
  const calendar = forced ?? preferred;
  const id = useId();
  const [parts, setParts] = useState<Parts>(() => partsOf(value, calendar));
  // What `parts` show. A value or calendar from outside (not the echo of our own onChange) replaces them.
  const [shown, setShown] = useState({ value, calendar });
  if (shown.value !== value || shown.calendar !== calendar) {
    setShown({ value, calendar });
    setParts(partsOf(value, calendar));
  }

  const isoOf = (p: Parts) =>
    p.day !== '' && p.month !== '' && p.year.length === 4
      ? fromParts({ day: +p.day, month: +p.month, year: +p.year }, calendar)
      : null;
  const complete = parts.day !== '' && parts.month !== '' && parts.year.length === 4;
  const invalid = complete && isoOf(parts) === null;

  const update = (next: Parts) => {
    const iso = isoOf(next);
    setParts(next);
    setShown({ value: iso, calendar });
    onChange(iso);
  };

  return (
    <fieldset
      className="m-0 flex min-w-0 flex-wrap items-end gap-2 border-0 p-0"
      aria-describedby={invalid ? `${id}-error` : undefined}
    >
      <legend className={`mb-1 p-0 ${fieldLabel}`}>{label}</legend>
      <label className="flex w-22 flex-col gap-1 text-small text-text">
        <span>{t('dates.day')}</span>
        <input
          inputMode="numeric"
          className={control}
          maxLength={2}
          size={2}
          value={parts.day}
          aria-invalid={invalid}
          onChange={(e) => update({ ...parts, day: e.target.value.replace(/\D/g, '') })}
        />
      </label>
      <label className="flex min-w-32 flex-col gap-1 text-small text-text">
        <span>{t('dates.month')}</span>
        <select
          className={control}
          value={parts.month}
          aria-invalid={invalid}
          onChange={(e) => update({ ...parts, month: e.target.value })}
        >
          <option value="" />
          {monthNames(calendar, i18n.language as Language).map((name, i) => (
            <option key={name} value={String(i + 1)}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex w-22 flex-col gap-1 text-small text-text">
        <span>{t('dates.year')}</span>
        <input
          inputMode="numeric"
          className={control}
          maxLength={4}
          size={4}
          value={parts.year}
          aria-invalid={invalid}
          onChange={(e) => update({ ...parts, year: e.target.value.replace(/\D/g, '') })}
        />
      </label>
      <button
        type="button"
        className={`m-0 min-h-control cursor-pointer rounded border-0 bg-transparent px-2 font-sans text-body text-link underline ${focusRing}`}
        onClick={() => update(partsOf(today(), calendar))}
      >
        {t('dates.today')}
      </button>
      {invalid && (
        <p id={`${id}-error`} role="alert" className={`basis-full ${fieldError}`}>
          {t('errors.invalidDate')}
        </p>
      )}
    </fieldset>
  );
}
