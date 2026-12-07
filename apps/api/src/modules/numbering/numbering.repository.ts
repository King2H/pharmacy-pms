import { sql } from 'kysely';
import type { DocumentType } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';

/**
 * Takes the next sequence number of a series and moves the counter on, in one statement. The row stays
 * locked until the caller's transaction ends, so concurrent posts wait in line: no two get the same number,
 * and a rollback gives the number back (no gap). The first number of a series creates its row.
 */
export async function takeNextSequence(
  tx: Queryable,
  series: { branchId: string; docType: DocumentType; year: number },
): Promise<number> {
  const row = await tx
    .insertInto('document_sequence')
    .values({ branch_id: series.branchId, doc_type: series.docType, year: series.year, next_value: 2 })
    .onConflict((oc) =>
      oc
        .columns(['branch_id', 'doc_type', 'year'])
        .doUpdateSet({ next_value: sql<number>`document_sequence.next_value + 1` }),
    )
    .returning(sql<number>`next_value - 1`.as('taken'))
    .executeTakeFirstOrThrow();
  return row.taken;
}
