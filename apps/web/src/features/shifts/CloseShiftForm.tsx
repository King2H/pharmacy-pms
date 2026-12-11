import { countedCash, DENOMINATIONS, type Denomination, type Shift } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useCloseShift } from './queries.js';
import { useBirr } from './ShiftDetails.js';

const WHOLE = /^\d{0,6}$/;

/**
 * The blind count at a shift close: how many of each note and coin, with the total as it is counted. What the
 * drawer should hold is shown only after the close, so the count is not steered by it. A variance beyond the
 * branch's threshold needs a note.
 */
export function CloseShiftForm({ shift, onClosed }: { shift: Shift; onClosed: (closed: Shift) => void }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const close = useCloseShift(shift.id);
  const [counts, setCounts] = useState<Partial<Record<Denomination, string>>>({});
  const [note, setNote] = useState('');
  const numbers = Object.fromEntries(
    DENOMINATIONS.flatMap((value) => {
      const count = Number(counts[value] || 0);
      return count > 0 ? [[value, count]] : [];
    }),
  ) as Partial<Record<Denomination, number>>;
  const total = countedCash(numbers).toFixed();
  const needsNote = close.error instanceof ApiError && close.error.code === 'VARIANCE_NOTE_REQUIRED';

  return (
    <form
      aria-labelledby="close-title"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        close.mutate(
          { denominations: numbers, ...(note.trim() ? { varianceNote: note.trim() } : {}) },
          { onSuccess: onClosed },
        );
      }}
    >
      <h2 id="close-title">{t('shifts.closeTitle', { number: shift.number })}</h2>
      <p>{t('shifts.blindHint')}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('shifts.denomination')}</th>
            <th scope="col">{t('shifts.count')}</th>
            <th scope="col" className="number">
              {t('shifts.amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {DENOMINATIONS.map((value) => (
            <tr key={value}>
              <th scope="row">{birr(value)}</th>
              <td>
                <input
                  aria-label={t('shifts.countOf', { value: birr(value) })}
                  inputMode="numeric"
                  autoComplete="off"
                  value={counts[value] ?? ''}
                  onChange={(event) => {
                    if (WHOLE.test(event.target.value)) setCounts((now) => ({ ...now, [value]: event.target.value }));
                  }}
                />
              </td>
              <td className="number">{birr(countedCash({ [value]: numbers[value] ?? 0 }).toFixed())}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              {t('shifts.countedCash')}
            </th>
            <td className="number" role="status">
              <strong>{birr(total)}</strong>
            </td>
          </tr>
        </tfoot>
      </table>
      <div className="field">
        <label htmlFor="variance-note">{t('shifts.varianceNote')}</label>
        <input
          id="variance-note"
          autoComplete="off"
          maxLength={500}
          value={note}
          aria-invalid={needsNote ? true : undefined}
          aria-describedby="variance-note-hint"
          onChange={(event) => setNote(event.target.value)}
        />
        <p id="variance-note-hint" className="field-hint">
          {t('shifts.varianceNoteHint')}
        </p>
      </div>
      {close.error && (
        <p role="alert" className="form-error">
          {needsNote ? t('shifts.noteNeeded') : errorMessage(t, close.error)}
        </p>
      )}
      <button type="submit" className="primary" disabled={close.isPending}>
        {t('shifts.close')}
      </button>
    </form>
  );
}
