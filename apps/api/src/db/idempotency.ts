import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { AppError } from '../lib/errors.js';
import type { Queryable } from './tx.js';

/**
 * Idempotency keys on the money documents of M6 (#186, CA-06), the same rule as a sale: the form makes a key once per
 * document; sent again with the same request it returns the document it made, and with another request it is refused.
 */
export type KeyedDocumentTable = 'customer_payment' | 'supplier_payment' | 'supplier_credit_note' | 'expense';

const LABELS: Record<KeyedDocumentTable, string> = {
  customer_payment: 'customer payment',
  supplier_payment: 'supplier payment',
  supplier_credit_note: 'supplier credit note',
  expense: 'expense',
};

/**
 * The request's fingerprint. A reference approval is left out: the request sent again after PAYMENT_REFERENCE_USED,
 * with a manager's approval, is still the same document.
 */
export function requestHash({
  referenceApproval: _referenceApproval,
  ...input
}: {
  idempotencyKey: string;
  referenceApproval?: unknown;
}): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

/** The document a key made, if any, at whichever branch. */
export async function findKeyedDocument(
  db: Queryable,
  table: KeyedDocumentTable,
  key: string,
): Promise<{ id: string; number: string; branchId: string; requestHash: string } | undefined> {
  return db
    .selectFrom(table)
    .select(['id', 'number', 'branch_id as branchId', 'request_hash as requestHash'])
    .where('idempotency_key', '=', key)
    .executeTakeFirst();
}

/**
 * In the document's transaction, before anything is written: holds the key until the transaction ends, so two
 * submissions wait for each other, and returns the id of the document the key already made (a resubmission), or
 * null for a new one. The same key with another request, or at another branch, is refused.
 */
export async function replayedDocument(
  tx: Queryable,
  table: KeyedDocumentTable,
  key: string,
  hash: string,
  branchId: string,
): Promise<string | null> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`pms.${table}`}), hashtext(${key}))`.execute(tx);
  const earlier = await findKeyedDocument(tx, table, key);
  if (!earlier) return null;
  if (earlier.requestHash !== hash || earlier.branchId !== branchId) {
    throw new AppError('IDEMPOTENCY_KEY_REUSED', `This key was used for another ${LABELS[table]}`, {
      number: earlier.number,
    });
  }
  return earlier.id;
}
