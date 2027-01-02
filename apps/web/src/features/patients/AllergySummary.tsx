import type { AllergyRecord, PatientAllergy } from '@pms/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';

/** What the entry is to: the generic, or what the patient said (uncoded, never checked). */
export function AllergySubstance({ entry }: { entry: PatientAllergy }) {
  const { t } = useTranslation();
  if (entry.generic) return <>{entry.generic.innName}</>;
  return (
    <>
      {entry.substance} <span className="text-text-muted">({t('allergies.uncoded')})</span>
    </>
  );
}

/** Not asked and recorded entries stand out by a red edge; "no known" is quiet but present (#160). */
const allergyRecord = 'my-4 border-0 border-l-3 border-solid px-3 py-[0.4rem]';

/**
 * A patient's allergy record as everyone who dispenses sees it (#160, CA-04): the status first, then each entry, then
 * the free text from before, kept apart as notes that are never checked. `actions` adds a column (the patient page's
 * remove buttons).
 */
export function AllergySummary({
  record,
  earlierNotes,
  actions,
}: {
  record: AllergyRecord;
  earlierNotes: string | null;
  actions?: (entry: PatientAllergy) => ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section
      className={record.status === 'no_known' ? `${allergyRecord} border-primary` : `${allergyRecord} border-danger`}
      aria-label={t('allergies.title')}
      role="note"
    >
      <p>
        <strong>{t(`allergies.status.${record.status}`)}</strong>
        {record.status === 'not_recorded' && <> — {t('allergies.notRecordedHelp')}</>}
        {record.changedAt && record.changedBy && (
          <span className="text-text-muted">
            {' · '}
            {t(record.status === 'no_known' ? 'allergies.noKnownBy' : 'allergies.changedBy', {
              name: record.changedBy.name,
            })}
            , <DateText value={record.changedAt} dateTime />
          </span>
        )}
      </p>
      {record.entries.length > 0 && (
        <>
          <table className="my-2" aria-label={t('allergies.title')}>
            <thead>
              <tr>
                <th scope="col">{t('allergies.substance')}</th>
                <th scope="col">{t('allergies.reactionType')}</th>
                <th scope="col">{t('allergies.severity')}</th>
                <th scope="col">{t('allergies.reaction')}</th>
                <th scope="col">{t('allergies.source')}</th>
                <th scope="col">{t('allergies.recorded')}</th>
                {actions && <td />}
              </tr>
            </thead>
            <tbody>
              {record.entries.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <AllergySubstance entry={entry} />
                  </th>
                  <td>{t(`allergies.reactionTypes.${entry.reactionType}`)}</td>
                  <td>
                    {entry.severity === 'severe' ? (
                      <strong>{t('allergies.severities.severe')}</strong>
                    ) : (
                      t(`allergies.severities.${entry.severity}`)
                    )}
                  </td>
                  <td>{entry.reaction ?? t('common.none')}</td>
                  <td>{t(`allergies.sources.${entry.source}`)}</td>
                  <td>
                    {entry.recordedBy.name}, <DateText value={entry.recordedAt} dateTime />
                  </td>
                  {actions && <td>{actions(entry)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-text-muted">{t('allergies.checkScope')}</p>
        </>
      )}
      {earlierNotes && (
        <p>
          <strong>{t('allergies.earlierNotes')}:</strong> {earlierNotes}
        </p>
      )}
    </section>
  );
}
