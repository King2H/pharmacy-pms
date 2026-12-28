import type { SystemStatusResponse } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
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
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('system.title')}</h1>
      <QueryState query={status}>{(data) => <StatusDetails status={data} />}</QueryState>
    </section>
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
  return (
    <>
      <p>
        {t(`system.level.${status.level}`)} · {t('system.checkedAt', { at: at(status.checkedAt) })}
      </p>
      {status.problems.length > 0 && (
        <ul className="alerts-panel" aria-label={t('system.problemsTitle')}>
          {status.problems.map((problem) => (
            <li key={`${problem.code}-${problem.subject ?? ''}`} className={`alert-item ${problem.level}`}>
              <span className="alert-text">{problemText(t, problem, (iso) => at(iso))}</span>
            </li>
          ))}
        </ul>
      )}

      <h2>{t('system.backupsTitle')}</h2>
      <dl className="details">
        <dt>{t('system.lastBackup')}</dt>
        <dd>{at(status.backups.lastSucceededAt)}</dd>
        <dt>{t('system.lastRestoreTest')}</dt>
        <dd>{at(status.backups.lastRestoreTestAt)}</dd>
        <dt>{t('system.offsite')}</dt>
        <dd>{t('system.offsiteNotSetUp')}</dd>
      </dl>
      <table>
        <caption>{t('system.recentBackups')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('system.started')}</th>
            <th scope="col">{t('system.kind')}</th>
            <th scope="col">{t('system.result')}</th>
            <th scope="col">{t('system.size')}</th>
          </tr>
        </thead>
        <tbody>
          {status.backups.recent.map((run) => (
            <tr key={run.startedAt}>
              <td>{at(run.startedAt)}</td>
              <td>{t(`system.kinds.${run.kind}`)}</td>
              <td>
                {t(`system.runStatus.${run.status}`)}
                {run.verification && ` (${t(`system.verification.${run.verification}`)})`}
                {run.error && <div className="muted">{run.error}</div>}
              </td>
              <td className="number">{run.sizeBytes === null ? '' : `${(run.sizeBytes / 1024 ** 2).toFixed(0)} MB`}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>{t('system.archivingTitle')}</h2>
      <dl className="details">
        <dt>{t('system.archiving')}</dt>
        <dd>{t(`system.archivingState.${!archiving.enabled ? 'off' : archiving.failing ? 'failing' : 'on'}`)}</dd>
        <dt>{t('system.lastArchived')}</dt>
        <dd>
          {archiving.lastArchivedWal && archiving.lastArchivedAt
            ? t('system.lastArchivedValue', {
                wal: archiving.lastArchivedWal,
                at: at(archiving.lastArchivedAt),
                minutes: Math.max(
                  0,
                  Math.floor((Date.parse(status.checkedAt) - Date.parse(archiving.lastArchivedAt)) / 60_000),
                ),
              })
            : t('system.never')}
        </dd>
        {archiving.lastFailedAt && (
          <>
            <dt>{t('system.lastArchiveFailure')}</dt>
            <dd>
              {archiving.lastFailedWal} · {at(archiving.lastFailedAt)}
            </dd>
          </>
        )}
        <dt>{t('system.timeline')}</dt>
        <dd>{status.baseBackups.timeline}</dd>
        <dt>{t('system.lastBaseBackup')}</dt>
        <dd>{at(status.baseBackups.lastSucceededAt)}</dd>
      </dl>
      {status.baseBackups.recent.length > 0 && (
        <table>
          <caption>{t('system.recentBaseBackups')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('system.started')}</th>
              <th scope="col">{t('system.result')}</th>
              <th scope="col">{t('system.size')}</th>
            </tr>
          </thead>
          <tbody>
            {status.baseBackups.recent.map((run) => (
              <tr key={run.startedAt}>
                <td>{at(run.startedAt)}</td>
                <td>
                  {t(`system.runStatus.${run.status}`)}
                  {run.error && <div className="muted">{run.error}</div>}
                </td>
                <td className="number">
                  {run.sizeBytes === null ? '' : `${(run.sizeBytes / 1024 ** 2).toFixed(0)} MB`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>{t('system.serviceTitle')}</h2>
      <dl className="details">
        <dt>{t('system.serviceReported')}</dt>
        <dd>{at(status.service.checkedAt)}</dd>
        <dt>{t('system.backupDisk')}</dt>
        <dd>{disk(status.service.backupDisk)}</dd>
        <dt>{t('system.databaseDisk')}</dt>
        <dd>{disk(status.service.databaseDisk)}</dd>
      </dl>

      <h2>{t('system.jobsTitle')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('system.job')}</th>
            <th scope="col">{t('system.lastSucceeded')}</th>
            <th scope="col">{t('system.lastFailed')}</th>
          </tr>
        </thead>
        <tbody>
          {status.jobs.map((job) => (
            <tr key={job.name}>
              <td>{t(`system.jobs.${job.name}`, { defaultValue: job.name })}</td>
              <td>{at(job.lastSucceededAt)}</td>
              <td>
                {job.lastFailedAt ? at(job.lastFailedAt) : ''}
                {job.lastError && <div className="muted">{job.lastError}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
