import { DEFAULT_TIME_ZONE, type ClockResponse, type SystemStatusResponse } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import {
  archiverState,
  backupHistory,
  baseBackupHistory,
  currentTimeline,
  recentBaseRuns,
  recentRuns,
  systemIdentifier,
} from '../backup/index.js';
import { clockReading, overallLevel, systemProblems } from './system.policy.js';
import {
  findJobStatuses,
  findServiceStatus,
  readDatabaseClock,
  recordJobEnd,
  recordJobStart,
} from './system.repository.js';

/** Use case: read the pharmacy's clock. The time zone becomes the signed-in branch's once sessions carry one (#18). */
export async function getClock(db: Queryable): Promise<ClockResponse> {
  return clockReading(await readDatabaseClock(db), DEFAULT_TIME_ZONE);
}

const RECENT_BACKUPS = 10;
const RECENT_BASE_BACKUPS = 5;

/** Use case: the system status page and its banner (#155). Read-only: nothing here changes what it reads. */
export async function getSystemStatus(db: Queryable): Promise<SystemStatusResponse> {
  const [now, history, runs, service, jobs, archiver, cluster, timeline, baseRuns] = await Promise.all([
    readDatabaseClock(db),
    backupHistory(db),
    recentRuns(db, RECENT_BACKUPS),
    findServiceStatus(db),
    findJobStatuses(db),
    archiverState(db),
    systemIdentifier(db),
    currentTimeline(db),
    recentBaseRuns(db, RECENT_BASE_BACKUPS),
  ]);
  const base = await baseBackupHistory(db, cluster);
  const archiving = {
    enabled: archiver.mode !== 'off',
    failing: archiver.failing,
    lastArchivedAt: archiver.lastArchivedAt,
    lastFailedAt: archiver.lastFailedAt,
  };
  const lastGood = runs.find((run) => run.status === 'succeeded');
  const problems = systemProblems({
    now,
    backups: { ...history, lastSizeBytes: lastGood?.size_bytes ? Number(lastGood.size_bytes) : null },
    service: {
      checkedAt: service?.checkedAt ?? null,
      backupDisk: service?.backupDisk ?? null,
      databaseDisk: service?.databaseDisk ?? null,
    },
    archiving: { ...archiving, serverStartedAt: archiver.serverStartedAt },
    baseBackups: {
      lastSucceededAt: base.lastSucceededAt,
      lastSucceededTimeline: base.lastSucceededTimeline,
      currentTimeline: timeline,
    },
    jobs,
  });
  const iso = (at: Date | null) => at?.toISOString() ?? null;
  return {
    checkedAt: now.toISOString(),
    level: overallLevel(problems),
    problems,
    backups: {
      lastSucceededAt: iso(history.lastSucceededAt),
      lastFailedAt: iso(history.lastFailedAt),
      lastRestoreTestAt: iso(history.lastRestoreTestAt),
      recent: runs.map((run) => ({
        kind: run.kind as SystemStatusResponse['backups']['recent'][number]['kind'],
        startedAt: run.started_at.toISOString(),
        status: run.status as SystemStatusResponse['backups']['recent'][number]['status'],
        fileName: run.file_name,
        sizeBytes: run.size_bytes === null ? null : Number(run.size_bytes),
        verification: run.verification as SystemStatusResponse['backups']['recent'][number]['verification'],
        error: run.error,
      })),
    },
    archiving: {
      enabled: archiving.enabled,
      failing: archiving.failing,
      lastArchivedWal: archiver.lastArchivedWal,
      lastArchivedAt: iso(archiver.lastArchivedAt),
      lastFailedWal: archiver.lastFailedWal,
      lastFailedAt: iso(archiver.lastFailedAt),
    },
    baseBackups: {
      lastSucceededAt: base.lastSucceededTimeline === timeline ? iso(base.lastSucceededAt) : null,
      timeline,
      recent: baseRuns.map((run) => ({
        startedAt: run.started_at.toISOString(),
        status: run.status as SystemStatusResponse['baseBackups']['recent'][number]['status'],
        fileName: run.file_name,
        sizeBytes: run.size_bytes === null ? null : Number(run.size_bytes),
        error: run.error,
      })),
    },
    service: {
      checkedAt: iso(service?.checkedAt ?? null),
      backupDisk: service?.backupDisk ?? null,
      databaseDisk: service?.databaseDisk ?? null,
    },
    jobs: jobs.map((job) => ({
      name: job.name,
      lastStartedAt: job.lastStartedAt.toISOString(),
      lastSucceededAt: iso(job.lastSucceededAt),
      lastFailedAt: iso(job.lastFailedAt),
      lastError: job.lastError,
    })),
  };
}

/** Records each run of a background job for the status page (#155), around the job itself. */
export function jobRecorder(db: Queryable) {
  return {
    started: (name: string, at: Date) => recordJobStart(db, name, at),
    ended: (name: string, at: Date, error: string | null) => recordJobEnd(db, name, at, error),
  };
}
