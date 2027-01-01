import type { SystemStatusResponse } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { alertEdge, alertItem, sectionHeading } from '../../components/ui/styles.js';
import { useCalendar } from '../../components/useCalendar.js';
import type { Language } from '../../i18n/index.js';
import { formatDateTime } from '../../lib/dates.js';
import { problemText } from './problemText.js';
import { useSystemStatus } from './queries.js';

const GB = 1024 ** 3;

/**
 * What keeps the pharmacy's data safe (#155): backups, WAL archiving and base backups for a restore to a moment
 * (#188), the backup service, the daily jobs and the disks.
 */
export function SystemStatusPage() {
  const { t } = useTranslation();
  const status = useSystemStatus();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('system.title')}</span>} />
        <QueryState query={status}>{(data) => <StatusDetails status={data} />}</QueryState>
      </section>
    </PageContainer>
  );
}

function StatusDetails({ status }: { status: SystemStatusResponse }) {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  const language = i18n.language as Language;
  const at = (iso: string | null) => (iso ? formatDateTime(iso, calendar, language) : t('system.never'));
  const disk = (value: { freeBytes: number; totalBytes: number } | null) =>
    value
      ? t('system.diskFree', {
          free: (value.freeBytes / GB).toFixed(1),
          total: (value.totalBytes / GB).toFixed(1),
          percent: Math.round((100 * value.freeBytes) / value.totalBytes),
        })
      : t('system.unknown');
  const archiving = status.archiving;
  const size = (bytes: number | null) => (bytes === null ? '' : `${(bytes / 1024 ** 2).toFixed(0)} MB`);
  const runError = (error: string | null) => error && <div className="text-small text-text-muted">{error}</div>;
  return (
    <>
      <p className="mt-0 mb-4 text-body text-text">
        {t(`system.level.${status.level}`)} · {t('system.checkedAt', { at: at(status.checkedAt) })}
      </p>
      {status.problems.length > 0 && (
        <ul className="mt-0 mb-6 list-none p-0" aria-label={t('system.problemsTitle')}>
          {status.problems.map((problem) => (
            <li key={`${problem.code}-${problem.subject ?? ''}`} className={`${alertItem} ${alertEdge[problem.level]}`}>
              <span className="flex-1">{problemText(t, problem, (iso) => at(iso))}</span>
            </li>
          ))}
        </ul>
      )}

      <h2 className={sectionHeading}>{t('system.backupsTitle')}</h2>
      <DetailList
        label={t('system.backupsTitle')}
        items={[
          { label: t('system.lastBackup'), value: at(status.backups.lastSucceededAt) },
          { label: t('system.lastRestoreTest'), value: at(status.backups.lastRestoreTestAt) },
          { label: t('system.offsite'), value: t('system.offsiteNotSetUp') },
        ]}
      />
      <Table caption={t('system.recentBackups')}>
        <thead>
          <tr>
            <Th>{t('system.started')}</Th>
            <Th>{t('system.kind')}</Th>
            <Th>{t('system.result')}</Th>
            <Th numeric>{t('system.size')}</Th>
          </tr>
        </thead>
        <tbody>
          {status.backups.recent.map((run) => (
            <tr key={run.startedAt}>
              <Td>{at(run.startedAt)}</Td>
              <Td>{t(`system.kinds.${run.kind}`)}</Td>
              <Td>
                {t(`system.runStatus.${run.status}`)}
                {run.verification && ` (${t(`system.verification.${run.verification}`)})`}
                {runError(run.error)}
              </Td>
              <Td numeric>{size(run.sizeBytes)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>

      <h2 className={sectionHeading}>{t('system.archivingTitle')}</h2>
      <DetailList
        label={t('system.archivingTitle')}
        items={[
          {
            label: t('system.archiving'),
            value: t(`system.archivingState.${!archiving.enabled ? 'off' : archiving.failing ? 'failing' : 'on'}`),
          },
          {
            label: t('system.lastArchived'),
            value:
              archiving.lastArchivedWal && archiving.lastArchivedAt
                ? t('system.lastArchivedValue', {
                    wal: archiving.lastArchivedWal,
                    at: at(archiving.lastArchivedAt),
                    minutes: Math.max(
                      0,
                      Math.floor((Date.parse(status.checkedAt) - Date.parse(archiving.lastArchivedAt)) / 60_000),
                    ),
                  })
                : t('system.never'),
          },
          archiving.lastFailedAt
            ? {
                label: t('system.lastArchiveFailure'),
                value: `${archiving.lastFailedWal ?? ''} · ${at(archiving.lastFailedAt)}`,
              }
            : null,
          { label: t('system.timeline'), value: status.baseBackups.timeline },
          { label: t('system.lastBaseBackup'), value: at(status.baseBackups.lastSucceededAt) },
        ]}
      />
      {status.baseBackups.recent.length > 0 && (
        <Table caption={t('system.recentBaseBackups')}>
          <thead>
            <tr>
              <Th>{t('system.started')}</Th>
              <Th>{t('system.result')}</Th>
              <Th numeric>{t('system.size')}</Th>
            </tr>
          </thead>
          <tbody>
            {status.baseBackups.recent.map((run) => (
              <tr key={run.startedAt}>
                <Td>{at(run.startedAt)}</Td>
                <Td>
                  {t(`system.runStatus.${run.status}`)}
                  {runError(run.error)}
                </Td>
                <Td numeric>{size(run.sizeBytes)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2 className={sectionHeading}>{t('system.serviceTitle')}</h2>
      <DetailList
        label={t('system.serviceTitle')}
        items={[
          { label: t('system.serviceReported'), value: at(status.service.checkedAt) },
          { label: t('system.backupDisk'), value: disk(status.service.backupDisk) },
          { label: t('system.databaseDisk'), value: disk(status.service.databaseDisk) },
        ]}
      />

      <Table caption={t('system.jobsTitle')}>
        <thead>
          <tr>
            <Th>{t('system.job')}</Th>
            <Th>{t('system.lastSucceeded')}</Th>
            <Th>{t('system.lastFailed')}</Th>
          </tr>
        </thead>
        <tbody>
          {status.jobs.map((job) => (
            <tr key={job.name}>
              <Td>{t(`system.jobs.${job.name}`, { defaultValue: job.name })}</Td>
              <Td>{at(job.lastSucceededAt)}</Td>
              <Td>
                {job.lastFailedAt ? at(job.lastFailedAt) : ''}
                {runError(job.lastError)}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
