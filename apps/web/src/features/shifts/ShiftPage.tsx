import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { CloseShiftForm } from './CloseShiftForm.js';
import { useShift } from './queries.js';
import { ShiftDetails } from './ShiftDetails.js';
import { Button, PageContainer, PageHeader } from '../../components/ui/index.js';

/** `/shifts/:id`: a shift's report. Whoever closes the day may close another user's open shift from here. */
export function ShiftPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { permissions, user } = useSignedIn();
  const shift = useShift(id);
  const [closing, setClosing] = useState(false);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <QueryState query={shift}>
          {(s) => {
            const mayClose =
              s.status === 'open' &&
              (permissions.includes('day.close') || (s.user.id === user.id && permissions.includes('shift.own')));
            return (
              <>
                <PageHeader
                  title={<span id="page-title">{t('shifts.title', { number: s.number })}</span>}
                  description={t(`shifts.statuses.${s.status}`)}
                  back={{ to: '/shifts', label: t('shifts.backToList') }}
                />
                <ShiftDetails shift={s} />
                {mayClose &&
                  (closing ? (
                    <CloseShiftForm shift={s} onClosed={() => setClosing(false)} />
                  ) : (
                    <div>
                      <Button variant="primary" onClick={() => setClosing(true)}>
                        {t('shifts.startClose')}
                      </Button>
                    </div>
                  ))}
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
