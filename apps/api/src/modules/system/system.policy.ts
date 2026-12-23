import {
  businessDate,
  toEthiopian,
  type ClockResponse,
  type SystemLevel,
  type SystemProblem,
  type SystemProblemCode,
} from '@pms/shared';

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
