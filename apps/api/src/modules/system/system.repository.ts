import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The database server's clock: one clock for every counter, whatever their own PCs say. */
export async function readDatabaseClock(db: Queryable): Promise<Date> {
  const { rows } = await sql<{ now: Date }>`SELECT now() AS now`.execute(db);
  const row = rows[0];
  if (!row) throw new Error('The database returned no time');
  return row.now;
}

export interface JobStatusRow {
  name: string;
  lastStartedAt: Date;
  lastSucceededAt: Date | null;
  lastFailedAt: Date | null;
  lastError: string | null;
}

/** A background job has started (#155). */
export async function recordJobStart(db: Queryable, name: string, at: Date): Promise<void> {
  await db
    .insertInto('daily_job_status')
    .values({ name, last_started_at: at })
    .onConflict((oc) => oc.column('name').doUpdateSet({ last_started_at: at }))
    .execute();
}

/** A background job has ended: a success keeps the last failure for the page; a failure keeps its error. */
export async function recordJobEnd(db: Queryable, name: string, at: Date, error: string | null): Promise<void> {
  const values = error === null ? { last_succeeded_at: at } : { last_failed_at: at, last_error: error.slice(0, 4000) };
  await db.updateTable('daily_job_status').set(values).where('name', '=', name).execute();
}

export async function findJobStatuses(db: Queryable): Promise<JobStatusRow[]> {
  return db
    .selectFrom('daily_job_status')
    .select([
      'name',
      'last_started_at as lastStartedAt',
      'last_succeeded_at as lastSucceededAt',
      'last_failed_at as lastFailedAt',
      'last_error as lastError',
    ])
    .orderBy('name')
    .execute();
}

export interface ServiceStatusRow {
  checkedAt: Date;
  backupDisk: { freeBytes: number; totalBytes: number };
  databaseDisk: { freeBytes: number; totalBytes: number } | null;
}

/** The backup service's last heartbeat, if it has ever reported. */
export async function findServiceStatus(db: Queryable): Promise<ServiceStatusRow | null> {
  const row = await db.selectFrom('backup_service_status').selectAll().executeTakeFirst();
  if (!row) return null;
  return {
    checkedAt: row.checked_at,
    backupDisk: { freeBytes: Number(row.backup_free_bytes), totalBytes: Number(row.backup_total_bytes) },
    databaseDisk:
      row.database_free_bytes === null || row.database_total_bytes === null
        ? null
        : { freeBytes: Number(row.database_free_bytes), totalBytes: Number(row.database_total_bytes) },
  };
}
