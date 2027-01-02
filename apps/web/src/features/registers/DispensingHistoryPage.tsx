import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DocumentHeader, documentQuiet } from '../../components/PrintedDocument.js';
import { PageContainer, Pager } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { AllergySummary, usePatient } from '../patients/index.js';
import { registersApi } from './api.js';
import { dispensingSheet, DispensingTable } from './DispensingTable.js';
import { useRegisterFilters } from './period.js';
import { useDispensingHistory } from './queries.js';

/**
 * `/patients/:id/dispensing` (#114): what one patient was given on prescription at this branch, newest first: the
 * whole history, printed and exported (#140). Each page read is audited as a read of the patient (#117).
 */
export function DispensingHistoryPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const patient = usePatient(id);
  const { page, pageSize, set } = useRegisterFilters([] as const);
  const history = useDispensingHistory(id, { page, pageSize });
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
    <PageContainer>
      <article aria-labelledby="page-title">
        <p className="mt-0 mb-2 print:hidden">
          <Link to="/patients" className={`inline-flex min-h-control items-center gap-1 text-body ${textLink}`}>
            <ArrowLeft aria-hidden="true" size={18} />
            <span>{t('registers.backToPatients')}</span>
          </Link>
        </p>
        <DocumentHeader
          id="page-title"
          title={t('registers.historyTitle', {
            name: patient.data ? `${patient.data.fullName} (${patient.data.code})` : '',
          })}
        />
        <ReportActions
          file={`dispensing-history-${patient.data?.code ?? id}`}
          sheet={sheet}
          disabled={!history.data || history.data.total === 0}
        />
        {patient.data && (
          <AllergySummary record={patient.data.allergyRecord} earlierNotes={patient.data.earlierAllergyNotes} printed />
        )}
        <QueryState query={history}>
          {(read) =>
            read.total === 0 ? (
              <p className={documentQuiet}>{t('registers.noHistory')}</p>
            ) : (
              <>
                <Pager
                  page={page}
                  pageSize={pageSize}
                  total={read.total}
                  onPage={(next) => set({ page: String(next) })}
                  onPageSize={(size) => set({ size: String(size) })}
                />
                <DispensingTable entries={read.entries} showPatient={false} labelledBy="page-title" />
              </>
            )
          }
        </QueryState>
      </article>
    </PageContainer>
  );
}
