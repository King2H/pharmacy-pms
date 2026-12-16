import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export type ReferenceDocumentType = 'sale' | 'sale_return' | 'supplier_payment' | 'expense' | 'customer_payment';

/** The document that first took a reference in a scope, if any (an override never counts as the first). */
export async function findReferenceUse(
  db: Queryable,
  scope: string,
  key: string,
): Promise<{ documentType: ReferenceDocumentType; documentNumber: string } | undefined> {
  return (await db
    .selectFrom('payment_reference')
    .select(['document_type as documentType', 'document_number as documentNumber'])
    .where('scope', '=', scope)
    .where('reference_key', '=', key)
    .where('override', 'is', null)
    .executeTakeFirst()) as { documentType: ReferenceDocumentType; documentNumber: string } | undefined;
}

/** Holds a reference until the transaction ends, so two documents cannot both take it at once. */
export async function lockReference(db: Queryable, scope: string, key: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.payment_reference'), hashtext(${`${scope} ${key}`}))`.execute(
    db,
  );
}

export interface NewPaymentReference {
  scope: string;
  reference: string;
  key: string;
  documentType: ReferenceDocumentType;
  documentId: string;
  documentNumber: string;
  approvalId: string | null;
}

export async function insertPaymentReferences(db: Queryable, rows: readonly NewPaymentReference[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insertInto('payment_reference')
    .values(
      rows.map((row) => ({
        scope: row.scope,
        reference: row.reference,
        reference_key: row.key,
        document_type: row.documentType,
        document_id: row.documentId,
        document_number: row.documentNumber,
        override: row.approvalId ? 'approved' : null,
        approval_id: row.approvalId,
      })),
    )
    .execute();
}
