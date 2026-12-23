import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';
import type { BackupHistory, BackupKind } from './backup.policy.js';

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

/** A few row counts of a restored copy, recorded with the checks so a restore test shows what it held. */
export async function restoredRowCounts(
  db: Queryable,
): Promise<{ auditEvents: number; sales: number; attachments: number }> {
  const { rows } = await sql<{ audit_events: string; sales: string; attachments: string }>`
    SELECT (SELECT count(*) FROM audit_event) AS audit_events,
           (SELECT count(*) FROM sale) AS sales,
           (SELECT count(*) FROM attachment) AS attachments`.execute(db);
  const row = rows[0]!;
  return { auditEvents: Number(row.audit_events), sales: Number(row.sales), attachments: Number(row.attachments) };
}
