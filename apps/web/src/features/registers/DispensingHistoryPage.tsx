import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { usePatient } from '../patients/index.js';
import { DispensingTable, Pager } from './DispensingTable.js';
import { useRegisterFilters } from './period.js';
import { useDispensingHistory } from './queries.js';

const PAGE_SIZE = 50;

/** `/patients/:id/dispensing` (#114): what one patient was given on prescription at this branch, newest first. */
export function DispensingHistoryPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const patient = usePatient(id);
  const { page, set } = useRegisterFilters([] as const);
  const history = useDispensingHistory(id, { page, pageSize: PAGE_SIZE });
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
        <button type="button" className="no-print" onClick={() => window.print()}>
          {t('registers.print')}
        </button>
      </div>
      {patient.data?.allergies && <p role="note">{t('registers.allergies', { allergies: patient.data.allergies })}</p>}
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
