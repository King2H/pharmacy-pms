import {
  businessDate,
  toEthiopian,
  type ClockResponse,
  type CspReportRequest,
  type SystemLevel,
  type SystemProblem,
  type SystemProblemCode,
} from '@pms/shared';
import { BASE_BACKUP_EVERY_MS } from '../backup/index.js';

/** Pure: what a moment means for the pharmacy's day, in the branch's time zone. */
export function clockReading(now: Date, timeZone: string): ClockResponse {
  const today = businessDate(now, timeZone);
  return { serverTime: now.toISOString(), timeZone, businessDate: today, ethiopianDate: toEthiopian(today) };
}

const HOUR = 3_600_000;

/** When a reading becomes a problem (#155, revised review CA-02). The 26 hours are the review's: a day and a margin. */
export const STATUS_LIMITS = {
  backupStaleMs: 26 * HOUR,
  restoreTestStaleMs: 8 * 24 * HOUR,
  serviceDownMs: 10 * 60_000,
  jobStaleMs: 26 * HOUR,
  diskWarningFraction: 0.1,
  diskCriticalFraction: 0.05,
  /**
   * Three times archive_timeout (5 minutes, deploy/compose.yml). The backup service writes its heartbeat every
   * minute, so even a quiet pharmacy fills a segment to archive every 5 minutes: 15 without one means it stopped.
   */
  archivingStaleMs: 15 * 60_000,
  /** A base backup is taken weekly (#188); a day's margin for one taken a night late. */
  baseBackupOverdueMs: BASE_BACKUP_EVERY_MS + 24 * HOUR,
} as const;

interface Disk {
  freeBytes: number;
  totalBytes: number;
}

export interface StatusReadings {
  now: Date;
  backups: {
    lastSucceededAt: Date | null;
    /** Only a failure since the last success. */
    lastFailedAt: Date | null;
    lastRestoreTestAt: Date | null;
    /** The newest successful backup's size: the next one needs about as much room. */
    lastSizeBytes: number | null;
  };
  service: { checkedAt: Date | null; backupDisk: Disk | null; databaseDisk: Disk | null };
  /** Continuous WAL archiving and base backups, for a restore to a moment (#188). */
  archiving: {
    enabled: boolean;
    failing: boolean;
    lastArchivedAt: Date | null;
    lastFailedAt: Date | null;
    /** Counts as the last archived segment's time when the server has archived none since it started. */
    serverStartedAt: Date;
  };
  baseBackups: {
    /** The newest successful base backup of this database. */
    lastSucceededAt: Date | null;
    lastSucceededTimeline: number | null;
    currentTimeline: number;
  };
  jobs: readonly { name: string; lastSucceededAt: Date | null; lastFailedAt: Date | null }[];
}

const RANK: Record<SystemLevel, number> = { critical: 0, warning: 1, info: 2 };

/** Pure: what needs someone's action, worst first. Warnings and critical problems are also shown as a banner. */
export function systemProblems(readings: StatusReadings): SystemProblem[] {
  const { now, backups, service } = readings;
  const age = (at: Date) => now.getTime() - at.getTime();
  const problems: SystemProblem[] = [];
  const add = (code: SystemProblemCode, level: SystemLevel, since: Date | null = null, subject: string | null = null) =>
    problems.push({ code, level, banner: level !== 'info', since: since?.toISOString() ?? null, subject });

  if (!backups.lastSucceededAt) add('backup_missing', 'critical');
  else if (age(backups.lastSucceededAt) > STATUS_LIMITS.backupStaleMs) {
    add('backup_stale', 'critical', backups.lastSucceededAt);
  }
  if (backups.lastFailedAt) add('backup_failed', 'warning', backups.lastFailedAt);
  if (backups.lastSucceededAt) {
    const tested = backups.lastRestoreTestAt;
    if (!tested || age(tested) > STATUS_LIMITS.restoreTestStaleMs) add('restore_test_stale', 'warning', tested);
  }
  if (!service.checkedAt || age(service.checkedAt) > STATUS_LIMITS.serviceDownMs) {
    add('backup_service_down', 'critical', service.checkedAt);
  }
  // The off-site copy comes with CA-11; until then the page says so, without a banner.
  add('offsite_not_set_up', 'info');

  const { archiving, baseBackups } = readings;
  if (!archiving.enabled) {
    // Only where PostgreSQL was set up without it, such as a developer's database: the nightly backup still runs.
    add('wal_archiving_off', 'info');
  } else {
    if (archiving.failing) add('wal_archiving_failed', 'critical', archiving.lastFailedAt);
    else if (age(archiving.lastArchivedAt ?? archiving.serverStartedAt) > STATUS_LIMITS.archivingStaleMs) {
      add('wal_archiving_stale', 'critical', archiving.lastArchivedAt);
    }
    // Restoring to a moment starts from a base backup of the timeline the database is on; after such a restore, an
    // older one cannot serve until the service has taken a new one.
    if (!baseBackups.lastSucceededAt || baseBackups.lastSucceededTimeline !== baseBackups.currentTimeline) {
      add('base_backup_missing', 'warning', baseBackups.lastSucceededAt);
    } else if (age(baseBackups.lastSucceededAt) > STATUS_LIMITS.baseBackupOverdueMs) {
      add('base_backup_overdue', 'warning', baseBackups.lastSucceededAt);
    }
  }

  for (const job of readings.jobs) {
    const failedSinceSuccess =
      job.lastFailedAt && (!job.lastSucceededAt || job.lastFailedAt.getTime() > job.lastSucceededAt.getTime());
    if (failedSinceSuccess) add('job_failed', 'warning', job.lastFailedAt, job.name);
    else if (!job.lastSucceededAt || age(job.lastSucceededAt) > STATUS_LIMITS.jobStaleMs) {
      add('job_stale', 'warning', job.lastSucceededAt, job.name);
    }
  }

  const next = backups.lastSizeBytes ?? 0;
  const diskLevel = (disk: Disk, room: number): SystemLevel | null => {
    const fraction = disk.freeBytes / disk.totalBytes;
    if (fraction < STATUS_LIMITS.diskCriticalFraction || disk.freeBytes < room) return 'critical';
    if (fraction < STATUS_LIMITS.diskWarningFraction || disk.freeBytes < 2 * room) return 'warning';
    return null;
  };
  const backupDisk = service.backupDisk && diskLevel(service.backupDisk, next);
  if (backupDisk) add('backup_disk_low', backupDisk);
  const databaseDisk = service.databaseDisk && diskLevel(service.databaseDisk, 0);
  if (databaseDisk) add('database_disk_low', databaseDisk);

  return problems.sort((a, b) => RANK[a.level] - RANK[b.level]);
}

/** The status's overall level: its worst problem's, or ok. */
export function overallLevel(problems: readonly SystemProblem[]): 'ok' | SystemLevel {
  return problems[0]?.level ?? 'ok';
}

/** One Content Security Policy violation, as the API logs it (#181). */
export interface CspViolation {
  document: string | null;
  directive: string | null;
  blocked: string | null;
  source: string | null;
  line: number | null;
  disposition: string | null;
}

/**
 * A URL without its query and fragment: the counter's addresses can carry search terms such as a patient's
 * name, which the log must not hold (the request log drops them too). Words such as `inline` stay as they are.
 */
function withoutQuery(value: string | null | undefined): string | null {
  if (!value) return null;
  const end = value.search(/[?#]/);
  return end === -1 ? value : value.slice(0, end);
}

/** Pure: the violations in a browser's report, in either of the two formats browsers send. */
export function cspViolations(report: CspReportRequest): CspViolation[] {
  if (!Array.isArray(report)) {
    const legacy = report['csp-report'];
    return [
      {
        document: withoutQuery(legacy['document-uri']),
        directive: legacy['effective-directive'] ?? legacy['violated-directive'] ?? null,
        blocked: withoutQuery(legacy['blocked-uri']),
        source: withoutQuery(legacy['source-file']),
        line: legacy['line-number'] ?? null,
        disposition: legacy.disposition ?? null,
      },
    ];
  }
  return report
    .filter((entry) => entry.type === 'csp-violation' && entry.body)
    .map(({ body }) => ({
      document: withoutQuery(body?.documentURL),
      directive: body?.effectiveDirective ?? null,
      blocked: withoutQuery(body?.blockedURL),
      source: withoutQuery(body?.sourceFile),
      line: body?.lineNumber ?? null,
      disposition: body?.disposition ?? null,
    }));
}
