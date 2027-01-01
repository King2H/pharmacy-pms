import { countedCash, DENOMINATIONS, type Denomination, type Shift } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useCloseShift } from './queries.js';
import { useBirr } from './ShiftDetails.js';
import { Button, Input, Table, Td, Th, TotalRow } from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';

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
      className={`${formPanel} flex max-w-2xl flex-col gap-4`}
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
      <h2 id="close-title" className="m-0 text-section font-semibold text-text">
        {t('shifts.closeTitle', { number: shift.number })}
      </h2>
      <p className="m-0 text-body text-text">{t('shifts.blindHint')}</p>
      <Table label={t('shifts.closeTitle', { number: shift.number })}>
        <thead>
          <tr>
            <Th>{t('shifts.denomination')}</Th>
            <Th>{t('shifts.count')}</Th>
            <Th numeric>{t('shifts.amount')}</Th>
          </tr>
        </thead>
        <tbody>
          {DENOMINATIONS.map((value) => (
            <tr key={value}>
              <Th scope="row">{birr(value)}</Th>
              <Td>
                <div className="w-28">
                  <Input
                    aria-label={t('shifts.countOf', { value: birr(value) })}
                    inputMode="numeric"
                    autoComplete="off"
                    value={counts[value] ?? ''}
                    onChange={(event) => {
                      if (WHOLE.test(event.target.value)) setCounts((now) => ({ ...now, [value]: event.target.value }));
                    }}
                  />
                </div>
              </Td>
              <Td numeric>{birr(countedCash({ [value]: numbers[value] ?? 0 }).toFixed())}</Td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <TotalRow>
            <Th scope="row" colSpan={2}>
              {t('shifts.countedCash')}
            </Th>
            <Td numeric role="status">
              <strong>{birr(total)}</strong>
            </Td>
          </TotalRow>
        </tfoot>
      </Table>
      <div className={fieldStack}>
        <label htmlFor="variance-note" className={fieldLabel}>
          {t('shifts.varianceNote')}
        </label>
        <Input
          id="variance-note"
          autoComplete="off"
          maxLength={500}
          value={note}
          aria-invalid={needsNote ? true : undefined}
          aria-describedby="variance-note-hint"
          onChange={(event) => setNote(event.target.value)}
        />
        <p id="variance-note-hint" className={`${fieldHint} m-0`}>
          {t('shifts.varianceNoteHint')}
        </p>
      </div>
      {close.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {needsNote ? t('shifts.noteNeeded') : errorMessage(t, close.error)}
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={close.isPending}>
          {t('shifts.close')}
        </Button>
      </div>
    </form>
  );
}
