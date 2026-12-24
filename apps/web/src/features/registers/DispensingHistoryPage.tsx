import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { AllergySummary, usePatient } from '../patients/index.js';
import { registersApi } from './api.js';
import { dispensingSheet, DispensingTable, Pager } from './DispensingTable.js';
import { useRegisterFilters } from './period.js';
import { useDispensingHistory } from './queries.js';

const PAGE_SIZE = 50;

/**
 * `/patients/:id/dispensing` (#114): what one patient was given on prescription at this branch, newest first: the
 * whole history, printed and exported (#140). Each page read is audited as a read of the patient (#117).
 */
export function DispensingHistoryPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const patient = usePatient(id);
  const { page, set } = useRegisterFilters([] as const);
  const history = useDispensingHistory(id, { page, pageSize: PAGE_SIZE });
  const sheet = async () =>
    dispensingSheet(
      t,
      t('registers.historySheet'),
      await allPages(async (next) => {
        const read = await registersApi.history(id, { page: next, pageSize: 200 });
        return { items: read.entries, total: read.total };
      }),
      false,
    );
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <p className="no-print">
        <Link to="/patients">{t('registers.backToPatients')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">
          {t('registers.historyTitle', {
            name: patient.data ? `${patient.data.fullName} (${patient.data.code})` : '',
          })}
        </h1>
      </div>
      <ReportActions
        file={`dispensing-history-${patient.data?.code ?? id}`}
        sheet={sheet}
        disabled={!history.data || history.data.total === 0}
      />
      {patient.data && (
        <AllergySummary record={patient.data.allergyRecord} earlierNotes={patient.data.earlierAllergyNotes} />
      )}
      <QueryState query={history}>
        {(read) =>
          read.total === 0 ? (
            <p className="muted">{t('registers.noHistory')}</p>
          ) : (
            <>
              <Pager
                page={page}
                pageSize={PAGE_SIZE}
                total={read.total}
                onPage={(next) => set({ page: String(next) })}
              />
              <DispensingTable entries={read.entries} showPatient={false} labelledBy="page-title" />
            </>
          )
        }
      </QueryState>
    </article>
  );
}
