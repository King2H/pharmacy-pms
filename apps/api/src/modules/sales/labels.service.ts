import {
  businessDate,
  frequencyText,
  type DispensingLabelPrint,
  type DispensingLabelPrintRequest,
  type DispensingLabelSheet,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findBranch, findLetterhead } from '../organization/index.js';
import {
  countLabelPrints,
  findOrderLabelHeader,
  findOrderLabelLines,
  findSaleLabelHeader,
  findSaleLabelLines,
  insertLabelPrint,
  lockDispensing,
  type LabelHeader,
} from './labels.repository.js';

/** The document labels are printed from: a sale, or a dispensing order verified before it is paid (#113). */
export type LabelDocument = { type: 'sale' | 'dispensing_order'; id: string };

async function readDocument(db: Queryable, branchId: string, document: LabelDocument) {
  const header =
    document.type === 'sale'
      ? await findSaleLabelHeader(db, branchId, document.id)
      : await findOrderLabelHeader(db, branchId, document.id);
  if (!header)
    throw new NotFoundError(document.type === 'sale' ? 'No such sale' : 'No such dispensing order', document);
  const lines =
    document.type === 'sale' ? await findSaleLabelLines(db, document.id) : await findOrderLabelLines(db, document.id);
  return { header, lines };
}

/** Why the labels of a dispensing cannot be printed, if they cannot. */
function unavailable(header: LabelHeader, lines: number): AppError | null {
  const reason = header.blocked ?? (lines === 0 || !header.prescription ? 'nothing' : null);
  if (reason === null) return null;
  const messages = {
    voided: 'The sale was voided: nothing it gave is labelled',
    cancelled: 'The dispensing order was cancelled',
    not_verified: 'A pharmacist verifies the order before its labels are printed',
    nothing: 'Nothing here gives a prescription item to label',
  };
  return new AppError('LABELS_UNAVAILABLE', messages[reason], { reason });
}

/**
 * Use case: the dispensing labels of a sale or a dispensing order (#115, FR-RX-6), one per line that gives a
 * prescription item, with the directions explained in both languages, the pharmacy, the patient and the pharmacist
 * who verified it, and how many times they were printed.
 */
export async function getLabels(
  db: Queryable,
  branchId: string,
  document: LabelDocument,
): Promise<DispensingLabelSheet> {
  const { header, lines } = await readDocument(db, branchId, document);
  const problem = unavailable(header, lines.length);
  if (problem) throw problem;
  const [letterhead, branch, prints] = await Promise.all([
    findLetterhead(db, branchId),
    findBranch(db, branchId),
    countLabelPrints(db, { saleId: header.saleId, orderId: header.orderId }),
  ]);
  if (!letterhead || !branch) throw new Error(`Branch ${branchId} has no letterhead`);
  const date = header.businessDate ?? businessDate(new Date(header.verifiedAt ?? Date.now()), branch.timeZone);
  return {
    document: { type: document.type, id: header.id, number: header.number },
    date,
    pharmacy: {
      nameEn: letterhead.buyer.nameEn,
      nameAm: letterhead.buyer.nameAm,
      licenceNo: letterhead.buyer.licenceNo,
    },
    branch: {
      nameEn: letterhead.branch.nameEn,
      nameAm: letterhead.branch.nameAm,
      address: letterhead.branch.address,
      phone: letterhead.branch.phone,
    },
    // A prescription always names its patient, and a dispensing of one is always verified (#112, #113).
    patient: header.patient!,
    prescription: header.prescription!,
    pharmacist: header.pharmacist!,
    labels: lines.map((line) => ({ ...line, frequencyText: frequencyText(line.frequency) })),
    prints,
  };
}

/**
 * Use case: record a print of dispensing labels, before the browser prints them. The first print of a dispensing
 * (its order and its sale together) is the original; any later one is a reprint, audited with who printed it and
 * which labels.
 */
export async function printLabels(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  document: LabelDocument,
  input: DispensingLabelPrintRequest,
): Promise<DispensingLabelPrint> {
  return withTransaction(db, async (tx) => {
    const { header, lines } = await readDocument(tx, branchId, document);
    const problem = unavailable(header, lines.length);
    if (problem) throw problem;
    const known = new Set(lines.map((line) => line.lineNo));
    const unknown = input.lineNos.filter((lineNo) => !known.has(lineNo));
    if (unknown.length > 0) {
      throw new ValidationError('These lines have no label', {
        issues: [{ path: ['body', 'lineNos'], message: `No label for line ${unknown.join(', ')}`, code: 'custom' }],
      });
    }
    const dispensing = { saleId: header.saleId, orderId: header.orderId };
    await lockDispensing(tx, dispensing);
    const printNo = (await countLabelPrints(tx, dispensing)) + 1;
    const lineNos = [...input.lineNos].sort((a, b) => a - b);
    await insertLabelPrint(tx, {
      branchId,
      saleId: document.type === 'sale' ? header.id : null,
      orderId: document.type === 'dispensing_order' ? header.id : null,
      printNo,
      lineNos,
      userId: actor.userId,
    });
    if (printNo > 1) {
      await recordAuditEvent(tx, {
        actor,
        action: document.type === 'sale' ? 'sale.labels_reprinted' : 'dispensing_order.labels_reprinted',
        entityId: header.id,
        data: { number: header.number, printNo, lines: lineNos, patient: header.patient?.code ?? null },
      });
    }
    return { printNo, reprint: printNo > 1 };
  });
}
