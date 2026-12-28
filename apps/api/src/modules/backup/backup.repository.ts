import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import { timelineOfSegment, type BackupHistory, type BackupKind, type BaseBackupHistory } from './backup.policy.js';

export interface BackupRunRow {
  id: string;
  kind: string;
  started_at: Date;
  finished_at: Date | null;
  status: string;
  file_name: string | null;
  size_bytes: string | null;
  sha256: string | null;
  verification: string | null;
  checks: unknown;
  error: string | null;
}

export async function insertRun(db: Queryable, kind: BackupKind, startedAt: Date): Promise<string> {
  const row = await db
    .insertInto('backup_run')
    .values({ kind, started_at: startedAt })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface RunSuccess {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  verification: 'readable' | 'restored';
  checks: Record<string, unknown> | null;
}

export async function markSucceeded(db: Queryable, id: string, result: RunSuccess): Promise<void> {
  await db
    .updateTable('backup_run')
    .set({
      status: 'succeeded',
      finished_at: sql<Date>`now()`,
      file_name: result.fileName,
      size_bytes: String(result.sizeBytes),
      sha256: result.sha256,
      verification: result.verification,
      checks: result.checks === null ? null : JSON.stringify(result.checks),
    })
    .where('id', '=', id)
    .execute();
}

export async function markFailed(
  db: Queryable,
  id: string,
  error: string,
  checks: Record<string, unknown> | null,
): Promise<void> {
  await db
    .updateTable('backup_run')
    .set({
      status: 'failed',
      finished_at: sql<Date>`now()`,
      error: error.slice(0, 4000),
      checks: checks === null ? null : JSON.stringify(checks),
    })
    .where('id', '=', id)
    .execute();
}

/** A run left `running` by a service that stopped half-way (power cut, container killed) is recorded as failed. */
export async function failAbandonedRuns(db: Queryable): Promise<number> {
  const result = await db
    .updateTable('backup_run')
    .set({
      status: 'failed',
      finished_at: sql<Date>`now()`,
      error: 'The backup service stopped before the backup finished.',
    })
    .where('status', '=', 'running')
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}

export async function history(db: Queryable): Promise<BackupHistory> {
  const row = await db
    .selectFrom('backup_run')
    .select([
      sql<Date | null>`max(started_at) FILTER (WHERE status = 'succeeded')`.as('last_succeeded'),
      sql<Date | null>`max(finished_at) FILTER (WHERE status = 'failed')`.as('last_failed'),
      sql<Date | null>`max(started_at) FILTER (WHERE status = 'succeeded' AND verification = 'restored')`.as(
        'last_restored',
      ),
    ])
    .executeTakeFirstOrThrow();
  const lastSucceededAt = row.last_succeeded;
  const lastFailedAt =
    row.last_failed && (!lastSucceededAt || row.last_failed.getTime() > lastSucceededAt.getTime())
      ? row.last_failed
      : null;
  return { lastSucceededAt, lastFailedAt, lastRestoreTestAt: row.last_restored };
}

/** The service's heartbeat and the disk space it sees (#155): one row, replaced every minute. */
export interface ServiceStatus {
  checkedAt: Date;
  backupDisk: { freeBytes: number; totalBytes: number };
  databaseDisk: { freeBytes: number; totalBytes: number } | null;
}

export async function reportServiceStatus(db: Queryable, status: ServiceStatus): Promise<void> {
  const values = {
    checked_at: status.checkedAt,
    backup_free_bytes: String(status.backupDisk.freeBytes),
    backup_total_bytes: String(status.backupDisk.totalBytes),
    database_free_bytes: status.databaseDisk ? String(status.databaseDisk.freeBytes) : null,
    database_total_bytes: status.databaseDisk ? String(status.databaseDisk.totalBytes) : null,
  };
  await db
    .insertInto('backup_service_status')
    .values({ singleton: true, ...values })
    .onConflict((oc) => oc.column('singleton').doUpdateSet(values))
    .execute();
}

export async function recentRuns(db: Queryable, limit: number): Promise<BackupRunRow[]> {
  return db.selectFrom('backup_run').selectAll().orderBy('started_at', 'desc').limit(limit).execute();
}

/** One lock for every backup, so the nightly one and one started by hand never run at once. */
const BACKUP_LOCK = 4_151_001;

/** Runs `work` holding the backup lock on one connection; null, without running it, if another backup holds it. */
export async function withBackupLock<T>(db: Queryable, work: () => Promise<T>): Promise<T | null> {
  return db.connection().execute(async (connection) => {
    const got = await sql<{ ok: boolean }>`SELECT pg_try_advisory_lock(${BACKUP_LOCK}) AS ok`.execute(connection);
    if (!got.rows[0]?.ok) return null;
    try {
      return await work();
    } finally {
      await sql`SELECT pg_advisory_unlock(${BACKUP_LOCK})`.execute(connection);
    }
  });
}

/** The scratch database a restore test restores into: a fixed name, so a cut-off test's leftover is replaced. */
export const SCRATCH_DATABASE = 'pms_restore_test';

export async function createScratchDatabase(db: Queryable): Promise<void> {
  await sql`DROP DATABASE IF EXISTS ${sql.id(SCRATCH_DATABASE)} WITH (FORCE)`.execute(db);
  await sql`CREATE DATABASE ${sql.id(SCRATCH_DATABASE)}`.execute(db);
}

export async function dropScratchDatabase(db: Queryable): Promise<void> {
  await sql`DROP DATABASE IF EXISTS ${sql.id(SCRATCH_DATABASE)} WITH (FORCE)`.execute(db);
}

/** What a restored copy holds, and whether every attachment's content still matches the fingerprint stored with it. */
export async function restoredRowCounts(
  db: Queryable,
): Promise<{ auditEvents: number; sales: number; attachments: number; attachmentsChanged: number }> {
  const { rows } = await sql<{ audit_events: string; sales: string; attachments: string; changed: string }>`
    SELECT (SELECT count(*) FROM audit_event) AS audit_events,
           (SELECT count(*) FROM sale) AS sales,
           (SELECT count(*) FROM attachment) AS attachments,
           (SELECT count(*) FROM attachment WHERE encode(sha256(content), 'hex') <> sha256) AS changed`.execute(db);
  const row = rows[0]!;
  return {
    auditEvents: Number(row.audit_events),
    sales: Number(row.sales),
    attachments: Number(row.attachments),
    attachmentsChanged: Number(row.changed),
  };
}

/** Whether a database already holds a pharmacy (it was set up): a restore must not overwrite one unasked. */
/** The migrations already applied, by name; none before the first migration has made the table. */
export async function appliedMigrations(db: Queryable): Promise<string[]> {
  if (!(await tableExists(db, 'pgmigrations'))) return [];
  const { rows } = await sql<{ name: string }>`SELECT name FROM pgmigrations`.execute(db);
  return rows.map((row) => row.name);
}

/** When the newest successful pre-upgrade backup started; null if none (or before backups existed, 0044). */
export async function lastPreUpgradeBackup(db: Queryable): Promise<Date | null> {
  if (!(await tableExists(db, 'backup_run'))) return null;
  const { rows } = await sql<{ at: Date | null }>`
    SELECT max(started_at) AS at FROM backup_run WHERE kind = 'pre_upgrade' AND status = 'succeeded'`.execute(db);
  return rows[0]?.at ?? null;
}

async function tableExists(db: Queryable, table: string): Promise<boolean> {
  const { rows } = await sql<{ ok: boolean }>`SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS ok`.execute(db);
  return rows[0]?.ok ?? false;
}

export async function holdsPharmacy(db: Queryable): Promise<boolean> {
  // Two statements: PostgreSQL resolves every table a statement names before running it, even in a branch it skips.
  if (!(await tableExists(db, 'organization'))) return false;
  const { rows } = await sql<{ n: string }>`SELECT count(*)::text AS n FROM organization`.execute(db);
  return Number(rows[0]?.n ?? 0) > 0;
}

/** Replaces a database with an empty one (run from the maintenance database); its sessions are ended. */
export async function recreateDatabase(maintenance: Queryable, name: string): Promise<void> {
  await sql`DROP DATABASE IF EXISTS ${sql.id(name)} WITH (FORCE)`.execute(maintenance);
  await sql`CREATE DATABASE ${sql.id(name)}`.execute(maintenance);
}

// Base backups (#188): their own record, so the nightly dump's history, banners and restore are unchanged.

export interface BaseBackupRunRow {
  id: string;
  started_at: Date;
  finished_at: Date | null;
  status: string;
  system_identifier: string;
  start_wal: string | null;
  file_name: string | null;
  size_bytes: string | null;
  sha256: string | null;
  error: string | null;
}

/** The database cluster's identifier: WAL is archived, and base backups belong, per cluster. */
export async function systemIdentifier(db: Queryable): Promise<string> {
  const { rows } = await sql<{ id: string }>`SELECT system_identifier::text AS id FROM pg_control_system()`.execute(db);
  return rows[0]!.id;
}

export async function insertBaseRun(db: Queryable, startedAt: Date, systemIdentifier: string): Promise<string> {
  const row = await db
    .insertInto('base_backup_run')
    .values({ started_at: startedAt, system_identifier: systemIdentifier })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function markBaseSucceeded(
  db: Queryable,
  id: string,
  result: { fileName: string; startWal: string; sizeBytes: number; sha256: string },
): Promise<void> {
  await db
    .updateTable('base_backup_run')
    .set({
      status: 'succeeded',
      finished_at: sql<Date>`now()`,
      file_name: result.fileName,
      start_wal: result.startWal,
      size_bytes: String(result.sizeBytes),
      sha256: result.sha256,
    })
    .where('id', '=', id)
    .execute();
}

export async function markBaseFailed(db: Queryable, id: string, error: string): Promise<void> {
  await db
    .updateTable('base_backup_run')
    .set({ status: 'failed', finished_at: sql<Date>`now()`, error: error.slice(0, 4000) })
    .where('id', '=', id)
    .execute();
}

/** A base backup left `running` by a service that stopped half-way is recorded as failed. */
export async function failAbandonedBaseRuns(db: Queryable): Promise<number> {
  const result = await db
    .updateTable('base_backup_run')
    .set({
      status: 'failed',
      finished_at: sql<Date>`now()`,
      error: 'The backup service stopped before the base backup finished.',
    })
    .where('status', '=', 'running')
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}

/** The base backup history of one cluster: a base backup of another cannot start a restore of this one. */
export async function baseHistory(db: Queryable, systemIdentifier: string): Promise<BaseBackupHistory> {
  const row = await db
    .selectFrom('base_backup_run')
    .select([
      sql<Date | null>`max(started_at) FILTER (WHERE status = 'succeeded')`.as('last_succeeded'),
      sql<Date | null>`max(finished_at) FILTER (WHERE status = 'failed')`.as('last_failed'),
      sql<string | null>`(array_agg(start_wal ORDER BY started_at DESC) FILTER (WHERE status = 'succeeded'))[1]`.as(
        'last_start_wal',
      ),
    ])
    .where('system_identifier', '=', systemIdentifier)
    .executeTakeFirstOrThrow();
  const lastSucceededAt = row.last_succeeded;
  const lastFailedAt =
    row.last_failed && (!lastSucceededAt || row.last_failed.getTime() > lastSucceededAt.getTime())
      ? row.last_failed
      : null;
  const lastSucceededTimeline = row.last_start_wal ? timelineOfSegment(row.last_start_wal) : null;
  return { lastSucceededAt, lastFailedAt, lastSucceededTimeline };
}

/** The timeline the database runs on: 1 until a point-in-time restore starts a new one. */
export async function currentTimeline(db: Queryable): Promise<number> {
  const { rows } = await sql<{ timeline: number }>`SELECT timeline_id AS timeline FROM pg_control_checkpoint()`.execute(
    db,
  );
  return rows[0]!.timeline;
}

/** Where a recovering server is: still replaying WAL, and the time of the last transaction it replayed. */
export async function recoveryState(db: Queryable): Promise<{ inRecovery: boolean; lastReplayedAt: Date | null }> {
  const { rows } = await sql<{ in_recovery: boolean; last_replayed: Date | null }>`
    SELECT pg_is_in_recovery() AS in_recovery, pg_last_xact_replay_timestamp() AS last_replayed`.execute(db);
  return { inRecovery: rows[0]!.in_recovery, lastReplayedAt: rows[0]!.last_replayed };
}

export async function recentBaseRuns(db: Queryable, limit: number): Promise<BaseBackupRunRow[]> {
  return db.selectFrom('base_backup_run').selectAll().orderBy('started_at', 'desc').limit(limit).execute();
}

export interface ArchiverState {
  mode: string;
  /** The last attempt to archive a segment failed (and none succeeded since). */
  failing: boolean;
  lastArchivedWal: string | null;
  lastArchivedAt: Date | null;
  lastFailedWal: string | null;
  lastFailedAt: Date | null;
  /** When the database server started: its archiving statistics are lost after a crash. */
  serverStartedAt: Date;
}

/** Whether PostgreSQL archives WAL, and how its last attempts went (pg_stat_archiver). */
export async function archiverState(db: Queryable): Promise<ArchiverState> {
  const { rows } = await sql<{
    mode: string;
    last_archived_wal: string | null;
    last_archived_time: Date | null;
    last_failed_wal: string | null;
    last_failed_time: Date | null;
    started: Date;
  }>`SELECT current_setting('archive_mode') AS mode, last_archived_wal, last_archived_time, last_failed_wal,
            last_failed_time, pg_postmaster_start_time() AS started
     FROM pg_stat_archiver`.execute(db);
  const row = rows[0]!;
  return {
    mode: row.mode,
    failing:
      row.last_failed_time !== null &&
      (row.last_archived_time === null || row.last_failed_time.getTime() > row.last_archived_time.getTime()),
    lastArchivedWal: row.last_archived_wal,
    lastArchivedAt: row.last_archived_time,
    lastFailedWal: row.last_failed_wal,
    lastFailedAt: row.last_failed_time,
    serverStartedAt: row.started,
  };
}
