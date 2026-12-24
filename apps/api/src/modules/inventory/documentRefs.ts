import type { DocumentRef } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { findInventoryDocumentNumbers } from './batches.repository.js';

/**
 * The trace report names the documents that moved a batch, but some belong to modules that depend on inventory
 * (goods receipts in purchasing; sales later). They plug a lookup in here at start-up (`app.ts`), so inventory
 * never depends on them.
 */
export type DocumentRefLookup = (
  db: Queryable,
  ids: readonly string[],
) => Promise<Map<string, { number: string; party: string | null }>>;

export type DocumentRefLookups = Readonly<Partial<Record<string, DocumentRefLookup>>>;

const own = (docType: 'OPN' | 'TRF' | 'RCL' | 'ADJ' | 'CNT' | 'EXQ' | 'DSP' | 'BCR'): DocumentRefLookup => {
  return async (db, ids) => {
    const numbers = await findInventoryDocumentNumbers(db, docType, ids);
    return new Map([...numbers].map(([id, number]) => [id, { number, party: null }]));
  };
};

const OWN: DocumentRefLookups = {
  OPN: own('OPN'),
  TRF: own('TRF'),
  RCL: own('RCL'),
  ADJ: own('ADJ'),
  CNT: own('CNT'),
  EXQ: own('EXQ'),
  DSP: own('DSP'),
  BCR: own('BCR'),
};

/** References for these documents; one whose type nobody looks up keeps its type and id, without a number. */
export async function documentRefs(
  db: Queryable,
  lookups: DocumentRefLookups,
  docs: readonly { docType: string; docId: string }[],
): Promise<(key: { docType: string; docId: string }) => DocumentRef> {
  const byType = new Map<string, Set<string>>();
  for (const doc of docs) byType.set(doc.docType, (byType.get(doc.docType) ?? new Set()).add(doc.docId));
  const found = new Map<string, { number: string; party: string | null }>();
  for (const [docType, ids] of byType) {
    const lookup = OWN[docType] ?? lookups[docType];
    if (!lookup) continue;
    for (const [id, ref] of await lookup(db, [...ids])) found.set(`${docType}|${id}`, ref);
  }
  return ({ docType, docId }) => {
    const ref = found.get(`${docType}|${docId}`);
    return { type: docType, id: docId, number: ref?.number ?? null, party: ref?.party ?? null };
  };
}
