import type { Receipt, ReceiptPrint, ReceiptPrintRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findLetterhead } from '../organization/index.js';
import { readSetting } from '../settings/index.js';
import { taxRegimeOn } from '../tax/index.js';
import { findSaleHeader, findSaleReceipt, insertReceiptPrint } from './sales.repository.js';
import { getSale } from './sales.service.js';

/**
 * Use case: a sale's receipt as it prints (#90, FR-POS-7): the sale without costs, the letterhead, how it was issued,
 * how many times it was printed, and the branch's printer width and the language of printed documents to start from.
 */
export async function getReceipt(db: Queryable, branchId: string, saleId: string): Promise<Receipt> {
  const sale = await getSale(db, branchId, saleId, false);
  // The receipt shows VAT under the regime in force on the sale's business date (#129).
  const [receipt, letterhead, regime, width, language] = await Promise.all([
    findSaleReceipt(db, saleId),
    findLetterhead(db, branchId),
    taxRegimeOn(db, sale.businessDate),
    readSetting(db, 'pos.receipt_width', branchId),
    readSetting(db, 'ui.default_language', branchId),
  ]);
  if (!receipt || !letterhead) throw new Error(`Sale ${sale.number} has no receipt or letterhead`);
  const { prints, ...issued } = receipt;
  return {
    sale,
    pharmacy: { ...letterhead.buyer, vatRegistered: regime === 'vat' },
    branch: {
      nameEn: letterhead.branch.nameEn,
      nameAm: letterhead.branch.nameAm,
      address: letterhead.branch.address,
      phone: letterhead.branch.phone,
    },
    ...issued,
    prints,
    width,
    language,
  };
}

/**
 * Use case: record a print of a sale's receipt, before the browser prints it. The first print is the original; any
 * later one is a COPY, and is audited with who printed it.
 */
export async function printReceipt(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  saleId: string,
  input: ReceiptPrintRequest,
): Promise<ReceiptPrint> {
  return withTransaction(db, async (tx) => {
    const sale = await findSaleHeader(tx, branchId, saleId);
    if (!sale) throw new NotFoundError('No such sale', { id: saleId });
    const printNo = await insertReceiptPrint(tx, { saleId, ...input, userId: actor.userId });
    if (printNo > 1) {
      await recordAuditEvent(tx, {
        actor,
        action: 'sale.receipt_reprinted',
        entityId: saleId,
        data: { number: sale.number, printNo, width: input.width, language: input.language },
      });
    }
    return { printNo, copy: printNo > 1 };
  });
}
