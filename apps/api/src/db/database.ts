import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DB } from './types.generated.js';

// PostgreSQL `date` (expiry dates, business dates) stays the 'YYYY-MM-DD' string the database sent.
// pg's default turns it into a JS Date at local midnight, which shifts the day in other time zones.
// `numeric` (money) and `bigint` already arrive as strings, which `Money` parses exactly.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

export interface Database {
  db: Kysely<DB>;
  /** Closes every connection; call once when the process stops. */
  close(): Promise<void>;
}

/** Opens a connection pool and a Kysely instance on it. */
export function createDatabase(connectionString: string, options: { max?: number } = {}): Database {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  return { db, close: () => db.destroy() };
}
