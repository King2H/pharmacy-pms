import { createHash } from 'node:crypto';
import {
  Money,
  requiredQualifications,
  UNREFERENCED_PAYMENT_METHOD_KINDS,
  type Sale,
  type SaleReturn,
  type SaleReturnRequest,
  type VoidSaleRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordApproval, verifyApproval, type VerifiedApproval } from '../approvals/index.js';
import { recordAuditEvent } from '../audit/index.js';
import { approveReferenceReuse, claimReferences, findPaymentMethod, methodScope } from '../finance/index.js';
import { lotRestriction, postMovements } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, type BranchRow, postingDate } from '../organization/index.js';
import { giveBackDispensed } from '../prescriptions/index.js';
import { readSetting } from '../settings/index.js';
import { recordShiftCash, requireOpenShift, shiftStaysOpen } from '../shifts/index.js';
import { giveCreditBack } from '../receivables/index.js';
import { lotsToReturn, returnRounding, returnShare } from './return.policy.js';
import {
  findReturnByKey,
  findSaleIdByNumber,
  findSaleReturnHeader,
  findSaleReturnLines,
  findSaleReturnLots,
  findSaleReturns,
  findSaleVoid,
  findSoldLots,
  insertSaleReturn,
  insertSaleVoid,
  lockSaleReversals,
  type NewReturnLine,
} from './returns.repository.js';
import { findSaleHeader, findSaleLines, findSalePayments, lockIdempotencyKey, newIds } from './sales.repository.js';
import { getSale, type SaleActor, type SaleContext } from './sales.service.js';

/**
 * Corrections of a sale (#92, FR-POS-8, Phase 1 §5.8 and G16, ADR-0007 §4): a void reverses all of it in its own
 * shift, a return takes back part of it later. Both are documents of their own; the sale never changes. Stock comes
 * back at the cost it left at (`void` and `sale_return` movements), so COGS and returns net out in the ledger, and the
 * cash refunded is recorded in the shift's own cash ledger (ADR-0016).
 */

const VOID = 'VOD';
const RETURN = 'SRT';
const VOID_APPROVER = 'pos.void';
const RESTOCKER = 'rx.dispense';

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

const fieldError = (path: (string | number)[], message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/** Use case: a sale of the branch found by its number, as typed or scanned from its receipt. */
export async function findSaleByNumber(
  db: Queryable,
  branchId: string,
  number: string,
  withCost: boolean,
): Promise<Sale> {
  const id = await findSaleIdByNumber(db, branchId, number);
  if (!id) throw new NotFoundError('No such sale', { number });
  return getSale(db, branchId, id, withCost);
}

/**
 * A void of a sale above `pos.void_approval_above` needs a second user with pos.void, verified before the transaction
 * like any approval.
 */
async function approveVoid(
  db: Queryable,
  context: Pick<SaleContext, 'limiter' | 'client'>,
  actor: SaleActor,
  branchId: string,
  total: string,
  input: VoidSaleRequest,
): Promise<VerifiedApproval | null> {
  const limit = await readSetting(db, 'pos.void_approval_above', branchId);
  if (limit === null || !Money.of(total).greaterThan(Money.of(limit))) return null;
  if (!input.approval) {
    throw new AppError('APPROVAL_REQUIRED', 'A void this large needs a second person to approve it', {
      permission: VOID_APPROVER,
      total,
      limit,
    });
  }
  return verifyApproval(db, context.limiter, context.client, {
    requesterId: actor.userId,
    branchId,
    permission: VOID_APPROVER,
    input: input.approval,
  });
}

/**
 * Use case: void a sale (G16) while the shift it was made in is open: every lot goes back where it came from at its
 * cost (`void` movements), the payments are reversed (the cash out of that shift's drawer), and the sale reads as
 * voided. A sale with returns, or voided already, is not voided.
 */
export async function voidSale(
  db: Queryable,
  context: Pick<SaleContext, 'limiter' | 'client'>,
  actor: SaleActor,
  branchId: string,
  saleId: string,
  input: VoidSaleRequest,
): Promise<Sale> {
  const sale = await findSaleHeader(db, branchId, saleId);
  if (!sale) throw new NotFoundError('No such sale', { id: saleId });
  const approval = await approveVoid(db, context, actor, branchId, sale.total, input);
  return withTransaction(db, async (tx) => {
    await lockSaleReversals(tx, saleId);
    const refuse = (reason: 'voided' | 'returned' | 'shift_closed') =>
      new AppError('SALE_NOT_VOIDABLE', 'This sale cannot be voided', { reason, number: sale.number });
    if (await findSaleVoid(tx, saleId)) throw refuse('voided');
    if ((await findSaleReturns(tx, saleId)).length > 0) throw refuse('returned');
    if (!(await shiftStaysOpen(tx, branchId, sale.shiftId))) throw refuse('shift_closed');

    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch);
    const { number } = await nextDocumentNumber(tx, { branch, docType: VOID, businessDate: today });
    const approvalId = approval
      ? await recordApproval(tx, approval, {
          requesterId: actor.userId,
          branchId,
          subject: { type: 'sale', id: saleId },
          details: { number: sale.number, void: number, total: sale.total },
          ip: actor.ip,
        })
      : null;
    await insertSaleVoid(tx, {
      saleId,
      number,
      branchId,
      shiftId: sale.shiftId,
      businessDate: today,
      reason: input.reason,
      approvalId,
      userId: actor.userId,
    });
    const lots = await findSoldLots(tx, saleId);
    await postMovements(
      tx,
      lots.map((lot) => ({
        branchId,
        lotId: lot.lotId,
        locationId: lot.locationId,
        qtyDelta: lot.quantity,
        movementType: 'void',
        unitCost: lot.unitCost,
        docType: VOID,
        docId: saleId,
        docLineId: lot.saleLineId,
        businessDate: today,
      })),
      actor.userId,
    );
    // What the sale dispensed is on the prescription again (#112).
    await giveBackDispensed(
      tx,
      (await findSaleLines(tx, saleId)).flatMap((line) =>
        line.prescriptionItem ? [{ itemId: line.prescriptionItem.id, baseQuantity: line.baseQuantity }] : [],
      ),
    );
    const payments = await findSalePayments(tx, saleId);
    await recordShiftCash(tx, {
      shiftId: sale.shiftId,
      kind: 'refund',
      amount: Money.sum(
        payments.filter((payment) => payment.method.kind === 'cash').map((payment) => Money.of(payment.amount)),
      ),
      docType: VOID,
      docId: saleId,
      userId: actor.userId,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'sale.voided',
      entityId: saleId,
      data: { number: sale.number, void: number, reason: input.reason, total: sale.total, approvalId },
    });
    return getSale(tx, branchId, saleId, actor.permissions.includes('costs.view'));
  });
}

/** Use case: one return of the branch; lot costs only with costs.view. */
export async function getSaleReturn(
  db: Queryable,
  branchId: string,
  returnId: string,
  withCost: boolean,
): Promise<SaleReturn> {
  const header = await findSaleReturnHeader(db, branchId, returnId);
  if (!header) throw new NotFoundError('No such return', { id: returnId });
  const [lines, lots] = await Promise.all([findSaleReturnLines(db, returnId), findSaleReturnLots(db, returnId)]);
  return {
    ...header,
    lines: lines.map(({ id, ...line }) => ({
      ...line,
      lots: lots
        .filter((lot) => lot.returnLineId === id)
        .map(({ returnLineId: _line, ...lot }) => ({ ...lot, unitCost: withCost ? lot.unitCost : null })),
    })),
  };
}

const fingerprint = ({ referenceApproval: _referenceApproval, ...input }: SaleReturnRequest) =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** The reference the refund takes (#122), in its method's scope. */
const refundClaims = (input: SaleReturnRequest) =>
  input.refund.reference === null
    ? []
    : [
        {
          scope: methodScope(input.refund.methodId),
          reference: input.refund.reference,
          path: ['refund', 'reference'],
        },
      ];

/** The refund method: active, with a reference if it needs one; customer credit is checked by `giveCreditBack`. */
async function refundMethod(tx: Queryable, input: SaleReturnRequest) {
  const method = await findPaymentMethod(tx, input.refund.methodId);
  if (!method) throw fieldError(['refund', 'methodId'], 'No such payment method');
  if (!method.isActive) throw fieldError(['refund', 'methodId'], 'This payment method is switched off');
  if (method.requiresReference && !input.refund.reference) {
    throw fieldError(['refund', 'reference'], 'Enter the transaction reference');
  }
  if (UNREFERENCED_PAYMENT_METHOD_KINDS.includes(method.kind) && input.refund.reference) {
    throw fieldError(['refund', 'reference'], 'Cash and credit refunds take no reference');
  }
  return method;
}

async function quarantineOf(tx: Queryable, branchId: string): Promise<string> {
  const quarantine = (await findBranchLocations(tx, branchId)).find(
    (location) => location.kind === 'quarantine' && location.isActive,
  );
  if (!quarantine) throw new Error(`Branch ${branchId} has no Quarantine location`);
  return quarantine.id;
}

/**
 * Use case: a customer return (Phase 1 §5.8) in one transaction, in the returner's open shift: lines of the sale, at
 * most what was sold of each less what earlier returns took, refunded at their share of what they were sold for
 * (`returnShare`), by one method. The stock goes to Quarantine, or with `restock` (a pharmacist, sealed and in date)
 * back where it was sold from; `sale_return` movements at the lots' cost. Sent again with the same idempotency key,
 * it returns the return it made.
 */
export async function returnSale(
  db: Queryable,
  context: SaleContext,
  actor: SaleActor,
  branchId: string,
  input: SaleReturnRequest,
): Promise<{ saleReturn: SaleReturn; replayed: boolean }> {
  const requestHash = fingerprint(input);
  const withCost = actor.permissions.includes('costs.view');
  if (input.lines.some((line) => line.restock) && !actor.permissions.includes(RESTOCKER)) {
    throw new AppError('QUALIFICATION_REQUIRED', 'Only a pharmacist puts returned stock back on the shelf', {
      permission: RESTOCKER,
      qualifications: requiredQualifications(RESTOCKER),
    });
  }
  const references = refundClaims(input);
  // A return this key already made took its reference: it is returned below, not refused.
  const referenceApproval = (await findReturnByKey(db, input.idempotencyKey))
    ? null
    : await approveReferenceReuse(
        db,
        { ...context, requesterId: actor.userId, branchId },
        references,
        input.referenceApproval,
      );
  return withTransaction(db, async (tx) => {
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const earlier = await findReturnByKey(tx, input.idempotencyKey);
    if (earlier) {
      if (earlier.requestHash !== requestHash || earlier.branchId !== branchId) {
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This key was used for another return', {
          number: earlier.number,
        });
      }
      return { saleReturn: await getSaleReturn(tx, branchId, earlier.id, withCost), replayed: true };
    }

    const sale = await findSaleHeader(tx, branchId, input.saleId);
    if (!sale) throw new NotFoundError('No such sale', { id: input.saleId });
    await lockSaleReversals(tx, sale.id);
    const voided = await findSaleVoid(tx, sale.id);
    if (voided) throw new AppError('SALE_VOIDED', 'This sale was voided', { number: sale.number, void: voided.number });
    const shift = await requireOpenShift(tx, branchId, actor.userId);
    const method = await refundMethod(tx, input);
    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch);
    const quarantine = await quarantineOf(tx, branchId);
    const [saleLines, soldLots, earlierReturns] = await Promise.all([
      findSaleLines(tx, sale.id),
      findSoldLots(tx, sale.id),
      findSaleReturns(tx, sale.id),
    ]);
    const returnedBefore = new Map<string, number>();
    for (const lot of soldLots) {
      const line = saleLines.find((l) => l.id === lot.saleLineId)!;
      returnedBefore.set(line.id, (returnedBefore.get(line.id) ?? 0) + lot.returned / line.unit.factor);
    }

    const [returnId, ...lineIds] = (await newIds(tx, input.lines.length + 1)) as [string, ...string[]];
    const lines: NewReturnLine[] = input.lines.map((request, index) => {
      const line = saleLines.find((l) => l.lineNo === request.lineNo);
      if (!line) throw fieldError(['lines', index, 'lineNo'], 'The sale has no such line');
      const before = returnedBefore.get(line.id) ?? 0;
      const left = line.quantity - before;
      if (request.quantity > left) {
        throw fieldError(['lines', index, 'quantity'], `At most ${left} of this line can still be returned`);
      }
      const baseQuantity = request.quantity * line.unit.factor;
      const taken = lotsToReturn(
        soldLots.filter((lot) => lot.saleLineId === line.id),
        baseQuantity,
      );
      if (!taken) throw new Error(`Sale line ${line.id} has fewer lots than its quantity`);
      if (request.restock && taken.some(({ lot }) => lotRestriction(lot, today) !== null)) {
        throw fieldError(['lines', index, 'restock'], 'This stock can no longer be sold: it goes to Quarantine');
      }
      const share = returnShare(line, before, request.quantity);
      return {
        id: lineIds[index]!,
        saleLineId: line.id,
        quantity: request.quantity,
        baseQuantity,
        amount: share.amount.toFixed(),
        taxAmount: share.taxAmount.toFixed(),
        disposition: request.restock ? 'restock' : 'quarantine',
        lots: taken.map(({ lot, quantity }) => ({
          saleLineLotId: lot.id,
          locationId: request.restock ? lot.locationId : quarantine,
          baseQuantity: quantity,
        })),
      };
    });

    const returnedNow = new Map(lines.map((line) => [line.saleLineId, line.quantity]));
    const completesSale = saleLines.every(
      (line) => (returnedBefore.get(line.id) ?? 0) + (returnedNow.get(line.id) ?? 0) === line.quantity,
    );
    const subtotal = Money.sum(lines.map((line) => Money.of(line.amount)));
    const rounding = returnRounding(subtotal, sale.rounding, completesSale);
    const total = subtotal.plus(rounding);
    if (method.kind === 'credit') await giveCreditBack(tx, sale, total);
    const { number } = await nextDocumentNumber(tx, { branch, docType: RETURN, businessDate: today });
    await insertSaleReturn(
      tx,
      {
        id: returnId,
        number,
        branchId,
        saleId: sale.id,
        shiftId: shift.id,
        businessDate: today,
        reason: input.reason,
        refundMethodId: method.id,
        refundReference: input.refund.reference,
        subtotal: subtotal.toFixed(),
        taxTotal: Money.sum(lines.map((line) => Money.of(line.taxAmount))).toFixed(),
        rounding: rounding.toFixed(),
        total: total.toFixed(),
        idempotencyKey: input.idempotencyKey,
        requestHash,
        userId: actor.userId,
      },
      lines,
    );
    await claimReferences(
      tx,
      references,
      { type: 'sale_return', id: returnId, number },
      { approval: referenceApproval, requesterId: actor.userId, branchId, ip: actor.ip },
    );
    const lotOf = new Map(soldLots.map((lot) => [lot.id, lot]));
    await postMovements(
      tx,
      lines.flatMap((line) =>
        line.lots.map((taken) => ({
          branchId,
          lotId: lotOf.get(taken.saleLineLotId)!.lotId,
          locationId: taken.locationId,
          qtyDelta: taken.baseQuantity,
          movementType: 'sale_return' as const,
          unitCost: lotOf.get(taken.saleLineLotId)!.unitCost,
          docType: RETURN,
          docId: returnId,
          docLineId: line.id,
          businessDate: today,
        })),
      ),
      actor.userId,
    );
    if (method.kind === 'cash') {
      await recordShiftCash(tx, {
        shiftId: shift.id,
        kind: 'refund',
        amount: total,
        docType: RETURN,
        docId: returnId,
        userId: actor.userId,
      });
    }
    await recordAuditEvent(tx, {
      actor,
      action: 'sale.returned',
      entityId: returnId,
      data: {
        number,
        sale: sale.number,
        reason: input.reason,
        total: total.toFixed(),
        refund: method.code,
        earlierReturns: earlierReturns.length,
        lines: lines.map((line, index) => ({
          lineNo: input.lines[index]!.lineNo,
          quantity: line.quantity,
          disposition: line.disposition,
        })),
      },
    });
    return { saleReturn: await getSaleReturn(tx, branchId, returnId, withCost), replayed: false };
  });
}
