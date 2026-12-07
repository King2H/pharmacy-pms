import type { Kysely } from 'kysely';
import type { DB } from './types.generated.js';

/**
 * What repositories run their SQL on: the database, or the transaction handed out by `withTransaction`.
 * Repository functions take it as their first argument, so the same function works inside and outside a
 * transaction (ADR-0001).
 */
export type Queryable = Kysely<DB>;

export interface TransactionOptions {
  /** When READ COMMITTED (PostgreSQL's default) is not enough. Stock allocation locks rows instead (ADR-0004). */
  isolationLevel?: 'repeatable read' | 'serializable';
}

/**
 * Runs `fn` in one database transaction: commits if it resolves, rolls back and rethrows if it throws.
 * The only way to open a transaction; services own the boundary, repositories only use `tx`.
 * A nested call is refused by Kysely rather than committing the outer transaction early.
 */
export async function withTransaction<T>(
  db: Kysely<DB>,
  fn: (tx: Queryable) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const transaction = db.transaction();
  return (options.isolationLevel ? transaction.setIsolationLevel(options.isolationLevel) : transaction).execute(fn);
}
