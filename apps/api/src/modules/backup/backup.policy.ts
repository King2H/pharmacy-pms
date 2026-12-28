// Backup rules (#151, Phase 1 §7.9): when a backup is due, when it must also be restored as a test, what the file is
// called and which files rotation keeps. Pure functions; the service does the work.

export type BackupKind = 'scheduled' | 'manual' | 'pre_upgrade';

export const BACKUP_KINDS: readonly BackupKind[] = ['scheduled', 'manual', 'pre_upgrade'];

/** How many copies rotation keeps: the newest of each of the last `daily` days, `weekly` weeks, `monthly` months. */
export interface Retention {
  daily: number;
  weekly: number;
  monthly: number;
}

export const DEFAULT_RETENTION: Retention = { daily: 14, weekly: 8, monthly: 12 };

/** A restore test at least this often: a backup is restored into a scratch database and its data verified. */
export const RESTORE_TEST_EVERY_MS = 7 * 24 * 60 * 60_000;

/** After a failed attempt, the next one waits this long (a full disk or a missing key is not fixed in a minute). */
export const RETRY_AFTER_FAILURE_MS = 15 * 60_000;

const FILE_PATTERN = /^pms-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-(scheduled|manual|pre_upgrade)\.dump\.gpg$/;

/** `pms-20261222T230000Z-scheduled.dump.gpg`: sorts by time, and says when and why without opening it. */
export function backupFileName(startedAt: Date, kind: BackupKind): string {
  const stamp = startedAt
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
  return `pms-${stamp}-${kind}.dump.gpg`;
}

/** When the file was made, from its name; null for a file that is not a finished backup (rotation leaves it). */
export function backupFileTime(fileName: string): Date | null {
  const m = FILE_PATTERN.exec(fileName);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const time = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  return Number.isNaN(time.getTime()) ? null : time;
}

/** Parses `HH:MM` (24-hour). */
export function parseBackupTime(value: string): { hour: number; minute: number } {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!m) throw new Error(`BACKUP_TIME must be HH:MM (24-hour), not "${value}"`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/** The calendar date and time of day of an instant in a time zone. */
function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** The instant of a local date and time in a zone (zones without daylight saving, such as Addis Ababa, are exact). */
function zonedInstant(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const seen = localParts(new Date(guess), timeZone);
  const offset = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute) - guess;
  return new Date(guess - offset);
}

/** The most recent moment the nightly backup was due: today's backup time, or yesterday's if it is not yet reached. */
export function lastScheduledMoment(now: Date, time: { hour: number; minute: number }, timeZone: string): Date {
  const local = localParts(now, timeZone);
  const today = zonedInstant(local.year, local.month, local.day, time.hour, time.minute, timeZone);
  if (today.getTime() <= now.getTime()) return today;
  const yesterday = new Date(Date.UTC(local.year, local.month - 1, local.day - 1));
  return zonedInstant(
    yesterday.getUTCFullYear(),
    yesterday.getUTCMonth() + 1,
    yesterday.getUTCDate(),
    time.hour,
    time.minute,
    timeZone,
  );
}

export interface BackupHistory {
  /** When the last backup that succeeded started (any kind); null if none ever has. */
  lastSucceededAt: Date | null;
  /** When the last attempt that failed finished; null if none has, or a later one succeeded. */
  lastFailedAt: Date | null;
  /** When the last backup that was restored as a test started; null if none has. */
  lastRestoreTestAt: Date | null;
}

/**
 * Whether the scheduled backup should run now: none has succeeded since the last nightly moment (so a server that
 * was off at that time catches up when it starts), and the last failure is not too recent to try again.
 */
export function isBackupDue(now: Date, scheduledMoment: Date, history: BackupHistory): boolean {
  if (history.lastSucceededAt && history.lastSucceededAt.getTime() >= scheduledMoment.getTime()) return false;
  if (history.lastFailedAt && now.getTime() - history.lastFailedAt.getTime() < RETRY_AFTER_FAILURE_MS) return false;
  return true;
}

/** Whether this backup should also be restored as a test: none has been in the last week. */
export function isRestoreTestDue(now: Date, history: BackupHistory): boolean {
  return !history.lastRestoreTestAt || now.getTime() - history.lastRestoreTestAt.getTime() >= RESTORE_TEST_EVERY_MS;
}

/** Monday of the ISO week, as a key. */
function weekKey(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - weekday);
  return date.toISOString().slice(0, 10);
}

/**
 * Which backup files to delete. Rotation keeps every file of the last `daily` local days that have one (so a backup
 * made by hand or before an upgrade never removes that night's), the newest file of each of the last `weekly` ISO
 * weeks and `monthly` months that have one (counting only periods with a backup, so a server that was off keeps its
 * older copies), and always the newest file. Files whose names are not finished backups are never deleted here.
 */
export function filesToDelete(fileNames: readonly string[], retention: Retention, timeZone: string): string[] {
  const backups = fileNames
    .map((name) => ({ name, time: backupFileTime(name) }))
    .filter((b): b is { name: string; time: Date } => b.time !== null)
    .sort((a, b) => b.time.getTime() - a.time.getTime() || b.name.localeCompare(a.name));
  if (backups.length === 0) return [];

  const keep = new Set<string>([backups[0]!.name]);
  const keepPerPeriod = (periodOf: (time: Date) => string, count: number, every: boolean) => {
    const seen = new Set<string>();
    for (const b of backups) {
      const period = periodOf(b.time);
      if (seen.has(period)) {
        if (every) keep.add(b.name);
        continue;
      }
      if (seen.size >= count) break;
      seen.add(period);
      keep.add(b.name);
    }
  };
  const keepNewestPerPeriod = (periodOf: (time: Date) => string, count: number) =>
    keepPerPeriod(periodOf, count, false);
  const local = (time: Date) => localParts(time, timeZone);
  keepPerPeriod(
    (t) => {
      const p = local(t);
      return `${p.year}-${p.month}-${p.day}`;
    },
    retention.daily,
    true,
  );
  keepNewestPerPeriod((t) => {
    const p = local(t);
    return weekKey(p.year, p.month, p.day);
  }, retention.weekly);
  keepNewestPerPeriod((t) => {
    const p = local(t);
    return `${p.year}-${p.month}`;
  }, retention.monthly);

  return backups.filter((b) => !keep.has(b.name)).map((b) => b.name);
}

/** Parses the retention counts (each a whole number from 1 to 1000). */
export function parseRetention(env: { daily?: string; weekly?: string; monthly?: string }): Retention {
  const parse = (name: keyof Retention, value: string | undefined) => {
    if (value === undefined || value === '') return DEFAULT_RETENTION[name];
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      throw new Error(`BACKUP_KEEP_${name.toUpperCase()} must be a whole number from 1 to 1000, not "${value}"`);
    }
    return n;
  };
  return {
    daily: parse('daily', env.daily),
    weekly: parse('weekly', env.weekly),
    monthly: parse('monthly', env.monthly),
  };
}

/** How recent a pre-upgrade backup must be for migrations to run on a pharmacy's database (#155, CA-02). */
export const PRE_UPGRADE_MAX_AGE_MS = 60 * 60_000;

export type MigrationGate =
  { allowed: true; reason: 'nothing_pending' | 'no_pharmacy' | 'recent_backup' | 'override' } | { allowed: false };

/**
 * Pure: may migrations run now? Always with nothing pending (a restart) or on a database without a pharmacy (a
 * first install, or the empty database a restore starts from). Otherwise only after a pre-upgrade backup from the
 * last hour, or when the owner overrides it knowingly.
 */
export function migrationGate(input: {
  pending: readonly string[];
  holdsPharmacy: boolean;
  lastPreUpgradeAt: Date | null;
  now: Date;
  override: boolean;
}): MigrationGate {
  if (input.pending.length === 0) return { allowed: true, reason: 'nothing_pending' };
  if (!input.holdsPharmacy) return { allowed: true, reason: 'no_pharmacy' };
  const age = input.lastPreUpgradeAt ? input.now.getTime() - input.lastPreUpgradeAt.getTime() : Infinity;
  if (age >= 0 && age <= PRE_UPGRADE_MAX_AGE_MS) return { allowed: true, reason: 'recent_backup' };
  if (input.override) return { allowed: true, reason: 'override' };
  return { allowed: false };
}

// Continuous WAL archiving and base backups (#188, CA-11, Phase 1 §7.9 layer L2). PostgreSQL's archive_command
// (deploy/postgres/archive-wal.sh) encrypts every finished WAL segment onto the second disk, under
// `wal/<system identifier>/`; a base backup taken once a week is where a point-in-time restore starts from.

/** A base backup at least this often: a restore replays the WAL from the newest one, so less WAL means less time. */
export const BASE_BACKUP_EVERY_MS = 7 * 24 * 60 * 60_000;

/** How many base backups are kept by default: the newest two, so the point-in-time window spans at least a week. */
export const DEFAULT_KEEP_BASE = 2;

const BASE_FILE_PATTERN = /^pms-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-base-(\d{1,20})-([0-9A-F]{24})\.tar\.gpg$/;

/** A WAL segment's name: timeline, then log and segment number, 24 hex digits that sort in WAL order. */
export const WAL_SEGMENT = /^[0-9A-F]{24}$/;

export interface BaseBackupFile {
  name: string;
  startedAt: Date;
  /** The database cluster it belongs to (pg_control_system()); WAL is archived per cluster. */
  systemIdentifier: string;
  /** The first WAL segment a restore from it needs. */
  startWal: string;
}

/**
 * `pms-20261228T223500Z-base-7456123456789012345-000000010000000000000003.tar.gpg`: when it started, the cluster
 * and the first WAL segment it needs, so pruning the WAL never needs the database.
 */
export function baseBackupFileName(startedAt: Date, systemIdentifier: string, startWal: string): string {
  if (!/^\d{1,20}$/.test(systemIdentifier)) throw new Error(`Not a system identifier: "${systemIdentifier}"`);
  if (!WAL_SEGMENT.test(startWal)) throw new Error(`Not a WAL segment name: "${startWal}"`);
  const stamp = startedAt
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
  return `pms-${stamp}-base-${systemIdentifier}-${startWal}.tar.gpg`;
}

/** What a base backup's name says; null for any other file. */
export function parseBaseBackupFileName(name: string): BaseBackupFile | null {
  const m = BASE_FILE_PATTERN.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, systemIdentifier, startWal] = m;
  const startedAt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  if (Number.isNaN(startedAt.getTime())) return null;
  return { name, startedAt, systemIdentifier: systemIdentifier!, startWal: startWal! };
}

/** The first WAL segment named in a base backup's `backup_label` (`START WAL LOCATION: 0/2000028 (file …)`). */
export function startWalOfLabel(label: string): string {
  const m = /^START WAL LOCATION: [0-9A-F]+\/[0-9A-F]+ \(file ([0-9A-F]{24})\)$/m.exec(label);
  if (!m) throw new Error('The base backup has no START WAL LOCATION in its backup_label');
  return m[1]!;
}

export interface BaseBackupHistory {
  /** When the last base backup of this cluster that succeeded started; null if none has. */
  lastSucceededAt: Date | null;
  /** When the last base backup that failed finished; null if none has, or a later one succeeded. */
  lastFailedAt: Date | null;
  /** The timeline the last successful one started on; null if none has. */
  lastSucceededTimeline: number | null;
}

/**
 * Whether a base backup is due now, at the nightly time: none of this cluster has succeeded in the six days before
 * the nightly moment (so one a week, after that night's dump), or none ever has (a new install, or a new cluster
 * after a restore, where no point-in-time restore is possible until one is taken). Also at once when the database
 * runs on another timeline than the last one (after a point-in-time restore, #188): the new history then has a base
 * backup of its own. A failure waits like a dump's.
 */
export function isBaseBackupDue(
  now: Date,
  scheduledMoment: Date,
  history: BaseBackupHistory,
  currentTimeline: number,
): boolean {
  if (history.lastFailedAt && now.getTime() - history.lastFailedAt.getTime() < RETRY_AFTER_FAILURE_MS) return false;
  if (history.lastSucceededTimeline !== null && history.lastSucceededTimeline !== currentTimeline) return true;
  const sixDays = BASE_BACKUP_EVERY_MS - 24 * 60 * 60_000;
  return !(history.lastSucceededAt && history.lastSucceededAt.getTime() >= scheduledMoment.getTime() - sixDays);
}

/** The timeline a WAL segment (or a segment-named file) belongs to: its first 8 hex digits. */
export function timelineOfSegment(name: string): number {
  if (!/^[0-9A-F]{8}/.test(name)) throw new Error(`${name} is not a WAL file name`);
  return parseInt(name.slice(0, 8), 16);
}

// Point-in-time recovery (#188 part 2, docs/restore.md).

/** Restore to the end of the archived WAL rather than to a time. */
export const RECOVER_TO_LATEST = 'latest';
export type RecoveryTarget = Date | typeof RECOVER_TO_LATEST;

const TARGET_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;

/**
 * The moment to restore to: `latest`, or a date and time with its time zone, such as `2026-12-28 10:15:00+03:00`.
 * A time without a zone is refused: the server's zone is UTC, the pharmacy's is not, and a guess would restore the
 * wrong three hours.
 */
export function parseRecoveryTarget(text: string, now: Date): RecoveryTarget {
  const value = text.trim();
  if (value === RECOVER_TO_LATEST) return RECOVER_TO_LATEST;
  if (!TARGET_PATTERN.test(value)) {
    throw new Error(
      `"${text}" is not a time to restore to: give "latest", or a date and time with its zone, ` +
        'such as 2026-12-28T10:15:00+03:00.',
    );
  }
  const iso = value
    .replace(' ', 'T')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
    .replace(/([+-]\d{2})$/, '$1:00');
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) throw new Error(`"${text}" is not a valid date and time.`);
  if (target.getTime() > now.getTime()) throw new Error(`${target.toISOString()} is in the future.`);
  return target;
}

/** A time as recovery_target_time takes it: PostgreSQL refuses ISO 8601's `Z` there, so the offset is written out. */
export function postgresTimestamp(at: Date): string {
  return at.toISOString().replace('T', ' ').replace(/Z$/, '+00');
}

/**
 * The base backup a recovery starts from: the newest that started before the target (any cluster: a dump restore
 * starts a new one), or the newest of all for `latest`. Null when there is none.
 */
export function chooseBaseBackup(fileNames: readonly string[], target: RecoveryTarget): BaseBackupFile | null {
  const candidates = fileNames
    .map(parseBaseBackupFileName)
    .filter((b): b is BaseBackupFile => b !== null)
    .filter((b) => target === RECOVER_TO_LATEST || b.startedAt.getTime() < target.getTime())
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || b.name.localeCompare(a.name));
  return candidates[0] ?? null;
}

/**
 * The archived files a recovery from a base backup needs, by name without `.gpg`: every segment from its first one
 * (on later timelines too, whose names sort after), and every timeline history file. Not the `.backup` markers,
 * which recovery does not read, nor anything left half-written.
 */
export function walToRestore(fileNames: readonly string[], startWal: string): string[] {
  return fileNames
    .filter((name) => name.endsWith('.gpg'))
    .map((name) => name.slice(0, -'.gpg'.length))
    .filter((name) => /^[0-9A-F]{8}\.history$/.test(name) || (WAL_SEGMENT.test(name) && name >= startWal))
    .sort();
}

/** Which base backups to delete: all but the newest `keep` (other files are left). */
export function baseBackupsToDelete(fileNames: readonly string[], keep: number): string[] {
  return fileNames
    .map(parseBaseBackupFileName)
    .filter((b): b is BaseBackupFile => b !== null)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || b.name.localeCompare(a.name))
    .slice(keep)
    .map((b) => b.name);
}

/**
 * Which archived WAL to delete, given the base backups that are kept. In a cluster's folder, every segment (and a
 * `.backup` or `.partial` file of one) older than the first segment the oldest kept base backup of that cluster
 * needs; timeline history files are always kept. The folder of another cluster (one the database was before a
 * restore from a dump) goes once no kept base backup belongs to it. The current cluster's WAL is never deleted
 * while it has no base backup: it is all there is until the first one is taken.
 */
export function walToDelete(
  folders: ReadonlyMap<string, readonly string[]>,
  keptBaseBackups: readonly string[],
  currentSystemIdentifier: string,
): { files: { folder: string; name: string }[]; folders: string[] } {
  const oldestStart = new Map<string, string>();
  for (const base of keptBaseBackups.map(parseBaseBackupFileName)) {
    if (!base) continue;
    const seen = oldestStart.get(base.systemIdentifier);
    if (seen === undefined || base.startWal < seen) oldestStart.set(base.systemIdentifier, base.startWal);
  }
  const files: { folder: string; name: string }[] = [];
  const wholeFolders: string[] = [];
  for (const [folder, names] of folders) {
    const start = oldestStart.get(folder);
    if (start === undefined) {
      if (folder !== currentSystemIdentifier && /^\d{1,20}$/.test(folder)) wholeFolders.push(folder);
      continue;
    }
    for (const name of names) {
      const segment = name.slice(0, 24);
      if (WAL_SEGMENT.test(segment) && segment < start) files.push({ folder, name });
    }
  }
  return { files, folders: wholeFolders.sort() };
}

/** Parses BACKUP_KEEP_BASE (a whole number from 1 to 100). */
export function parseKeepBase(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_KEEP_BASE;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new Error(`BACKUP_KEEP_BASE must be a whole number from 1 to 100, not "${value}"`);
  }
  return n;
}
