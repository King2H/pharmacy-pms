import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The database server's clock: one clock for every counter, whatever their own PCs say. */
export async function readDatabaseClock(db: Queryable): Promise<Date> {
  const { rows } = await sql<{ now: Date }>`SELECT now() AS now`.execute(db);
  const row = rows[0];
  if (!row) throw new Error('The database returned no time');
  return row.now;
}
