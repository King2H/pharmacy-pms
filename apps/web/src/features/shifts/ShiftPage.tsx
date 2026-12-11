import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { CloseShiftForm } from './CloseShiftForm.js';
import { useShift } from './queries.js';
import { ShiftDetails } from './ShiftDetails.js';

/** `/shifts/:id`: a shift's report. Whoever closes the day may close another user's open shift from here. */
export function ShiftPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { permissions, user } = useSignedIn();
  const shift = useShift(id);
  const [closing, setClosing] = useState(false);
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/shifts">{t('shifts.backToList')}</Link>
      </p>
      <QueryState query={shift}>
        {(s) => {
          const mayClose =
            s.status === 'open' &&
            (permissions.includes('day.close') || (s.user.id === user.id && permissions.includes('shift.own')));
          return (
            <>
              <h1 id="page-title">{t('shifts.title', { number: s.number })}</h1>
              <p>{t(`shifts.statuses.${s.status}`)}</p>
              <ShiftDetails shift={s} />
              {mayClose &&
                (closing ? (
                  <CloseShiftForm shift={s} onClosed={() => setClosing(false)} />
                ) : (
                  <button type="button" className="primary" onClick={() => setClosing(true)}>
                    {t('shifts.startClose')}
                  </button>
                ))}
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
