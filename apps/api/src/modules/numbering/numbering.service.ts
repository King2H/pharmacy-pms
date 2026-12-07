import { formatDocumentNumber, parseIsoDate, type DocumentType } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { takeNextSequence } from './numbering.repository.js';

export interface DocumentNumber {
  /** `B01-SAL-2026-000123`. */
  number: string;
  year: number;
  sequence: number;
}

/**
 * The next gapless number for a document (Phase 1 §7.5): per branch, per type, per calendar year of the
 * document's business date. Call it with the transaction that posts the document, never on its own: the
 * number is only final when that transaction commits.
 */
export async function nextDocumentNumber(
  tx: Queryable,
  input: { branch: { id: string; code: string }; docType: DocumentType; businessDate: string },
): Promise<DocumentNumber> {
  const { year } = parseIsoDate(input.businessDate);
  const sequence = await takeNextSequence(tx, { branchId: input.branch.id, docType: input.docType, year });
  return {
    number: formatDocumentNumber({ branchCode: input.branch.code, docType: input.docType, year, sequence }),
    year,
    sequence,
  };
}
