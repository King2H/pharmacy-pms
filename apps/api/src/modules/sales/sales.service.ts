import { createHash } from 'node:crypto';
import {
  changeDue,
  discountPercent,
  Money,
  paymentBalance,
  requiredQualifications,
  saleTaxRate,
  saleTotals,
  withinDiscountLimit,
  type CompleteSaleRequest,
  type LateEntry,
  type PaymentMethod,
  type Sale,
  type SaleTotals,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import {
  discountLimit,
  recordApproval,
  verifyApproval,
  type ApprovalClient,
  type VerifiedApproval,
} from '../approvals/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { saleUnitsByIds, taxCategoriesOn, type SaleUnitRef } from '../catalogue/index.js';
import {
  approveReferenceReuse,
  claimReferences,
  findPaymentMethod,
  methodScope,
  type ReferenceClaim,
} from '../finance/index.js';
import { allocateStockLines, postMovements } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, type BranchRow, postingDate } from '../organization/index.js';
import { allergyAudit, allergyCheckOf, checkAllergies, recordAllergyCheck } from '../patients/index.js';
import { dispense, verifyingPermission, type DispensingLine } from '../prescriptions/index.js';
import { findCurrentUnitPrices } from '../pricing/index.js';
import { readSetting } from '../settings/index.js';
import { recordShiftCash, requireOpenShift } from '../shifts/index.js';
import { takeCredit } from '../receivables/index.js';
import { salesTaxOn } from '../tax/index.js';
import { internalReceiptIssuer, type ReceiptIssuer } from './receiptIssuer.js';
import { lateEntryProblem, lineBelowCost, lineProblem, paymentProblem, type PaymentProblem } from './sale.policy.js';
import { findReturnedQuantities, findSaleReturns, findSaleVoid } from './returns.repository.js';
import {
  findSaleByKey,
  findSaleBySlip,
  findSaleHeader,
  findSaleLineLots,
  findSaleLines,
  findSalePayments,
  insertSale,
  lockIdempotencyKey,
  newIds,
  type NewSaleLine,
  type NewSaleLineLot,
} from './sales.repository.js';

/** Who sells: their permissions decide a FEFO override (G5) and whether costs are shown. */
export interface SaleActor extends AuditActor {
  userId: string;
  permissions: readonly string[];
}

const SALE = 'SAL';

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

const fieldError = (path: (string | number)[], message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/**
 * The request's fingerprint: the same idempotency key with another request is refused. The approval and the
 * verification and the allergy check are left out: the sale sent again after APPROVAL_REQUIRED, VERIFICATION_REQUIRED
 * or ALLERGY_CHECK_REQUIRED, or with another user typing, is still the same sale.
 */
/** Who may see a patient's health information on a sale or order (the allergy check, #160). */
export const seesPatients = (permissions: readonly string[]) =>
  permissions.includes('patients.view') || permissions.includes('patients.manage');

const fingerprint = ({
  approval: _approval,
  verification: _verification,
  allergyCheck: _allergyCheck,
  referenceApproval: _referenceApproval,
  ...input
}: CompleteSaleRequest) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** The references the sale's payments take (#122), each in its method's scope. */
const referenceClaims = (input: CompleteSaleRequest): ReferenceClaim[] =>
  input.payments.flatMap((payment, index) =>
    payment.reference === null
      ? []
      : [
          {
            scope: methodScope(payment.methodId),
            reference: payment.reference,
            path: ['payments', index, 'reference'],
          },
        ],
  );

const DISCOUNT_APPROVER = 'pos.discount';

function discountApprovalRequired(totals: SaleTotals, limit: string | null): AppError {
  return new AppError(
    'APPROVAL_REQUIRED',
    'This discount is above your limit: someone whose own limit covers it approves it',
    { permission: DISCOUNT_APPROVER, percent: discountPercent(totals), limit },
  );
}

/**
 * The sale's figures with its discounts. A discount larger than what it comes off is refused at its field, and so is
 * one that leaves nothing to pay (a sale is never given away; a free line among paid ones is).
 */
function discountedTotals(
  input: CompleteSaleRequest,
  prices: readonly string[],
  taxRates: readonly string[],
  cashRounding: string | null,
): SaleTotals {
  const totals = saleTotals(
    input.lines.map((line, index) => ({
      unitPrice: prices[index]!,
      quantity: line.quantity,
      taxRate: taxRates[index]!,
      discount: line.discount ?? null,
    })),
    cashRounding,
    input.discount ?? null,
  );
  const [excessive] = totals.excessiveLines;
  if (excessive !== undefined) throw fieldError(['lines', excessive, 'discount'], 'More than the line comes to');
  if (totals.excessiveSaleDiscount) throw fieldError(['discount'], 'More than the sale comes to');
  if (totals.subtotal.isZero()) {
    throw fieldError(input.discount ? ['discount'] : ['lines', 0, 'discount'], 'Something must be left to pay');
  }
  return totals;
}

const hasDiscount = (input: CompleteSaleRequest) =>
  input.discount !== undefined || input.lines.some((line) => line.discount !== undefined);

/** What the seller needs to give a discount above their limit, the terminal the approver types at. */
export interface SaleContext {
  limiter: AttemptLimiter;
  client: ApprovalClient;
  /** Issues the sale's receipt in its transaction (#90); the internal receipt unless a fiscal issuer is given. */
  issuer?: ReceiptIssuer;
}

/**
 * A discount above the seller's limit needs a second user whose own limit covers it (G17), verified before the
 * transaction like any approval, on the prices in force. A sale this key already made needs none: it is returned.
 */
async function approveDiscount(
  db: Queryable,
  context: SaleContext,
  actor: SaleActor,
  branchId: string,
  input: CompleteSaleRequest,
  limit: string | null,
): Promise<VerifiedApproval | null> {
  if (!hasDiscount(input) || (await findSaleByKey(db, input.idempotencyKey))) return null;
  const priced = await pricedUnits(db, input);
  const preview = discountedTotals(
    input,
    priced.map(({ price }) => price),
    priced.map(() => '0'),
    null,
  );
  if (withinDiscountLimit(preview, limit)) return null;
  if (!input.approval) throw discountApprovalRequired(preview, limit);
  return verifyApproval(db, context.limiter, context.client, {
    requesterId: actor.userId,
    branchId,
    permission: DISCOUNT_APPROVER,
    input: input.approval,
    covers: async (approverId) => withinDiscountLimit(preview, await discountLimit(db, approverId)),
  });
}

/** Who verified a sale that dispenses a prescription: the seller, or a second user whose approval records it. */
export interface Verification {
  verifierId: string;
  approval: VerifiedApproval | null;
}

/**
 * A sale that dispenses a prescription is verified by a pharmacist (#112, R3, ADR-0007 point 2): the seller when
 * their qualification grants the permission (rx.controlled for a controlled medicine, rx.dispense otherwise), or a
 * second user who types their credentials at the counter, checked like an approval before the transaction. A sale
 * this key already made needs none: it is returned.
 */
async function verifyDispensing(
  db: Queryable,
  context: SaleContext,
  actor: SaleActor,
  branchId: string,
  input: CompleteSaleRequest,
): Promise<Verification | null> {
  if (input.prescriptionId === null || (await findSaleByKey(db, input.idempotencyKey))) return null;
  const mode = await readSetting(db, 'pos.counter_mode', branchId);
  if (mode === 'two_step') {
    throw new AppError('COUNTER_MODE', 'A prescription is dispensed through a dispensing order at this branch', {
      mode,
    });
  }
  const units = await saleUnitsByIds(
    db,
    input.lines.map((line) => line.unitId),
  );
  const permission = verifyingPermission(units.map((unit) => unit.productClass));
  if (actor.permissions.includes(permission)) return { verifierId: actor.userId, approval: null };
  if (!input.verification) {
    throw new AppError('VERIFICATION_REQUIRED', 'A pharmacist verifies the prescription', {
      permission,
      qualifications: requiredQualifications(permission),
    });
  }
  const approval = await verifyApproval(db, context.limiter, context.client, {
    requesterId: actor.userId,
    branchId,
    permission,
    input: { ...input.verification, reason: 'Verified the prescription dispensed' },
  });
  return { verifierId: approval.approverId, approval };
}

/**
 * Use case: one sale of the branch; lot costs only with costs.view, and the allergy check (health information: the
 * warnings and the override's note) only to those who see patients.
 */
export async function getSale(
  db: Queryable,
  branchId: string,
  saleId: string,
  withCost: boolean,
  withAllergyCheck = false,
): Promise<Sale> {
  const header = await findSaleHeader(db, branchId, saleId);
  if (!header) throw new NotFoundError('No such sale', { id: saleId });
  const [lines, lots, payments, voided, returns, returned] = await Promise.all([
    findSaleLines(db, saleId),
    findSaleLineLots(db, saleId),
    findSalePayments(db, saleId),
    findSaleVoid(db, saleId),
    findSaleReturns(db, saleId),
    findReturnedQuantities(db, saleId),
  ]);
  const change = Money.sum(payments.map((payment) => Money.of(payment.change ?? '0')));
  const dispensing = header.dispensing && {
    ...header.dispensing,
    allergyCheck: withAllergyCheck ? await allergyCheckOf(db, { saleId }) : null,
  };
  return {
    ...header,
    dispensing,
    change: change.toFixed(),
    voided,
    returns,
    lines: lines.map(({ id, ...line }) => ({
      ...line,
      returned: returned.get(id) ?? 0,
      lots: lots
        .filter((lot) => lot.saleLineId === id)
        .map(({ saleLineId: _line, ...lot }) => ({ ...lot, unitCost: withCost ? lot.unitCost : null })),
    })),
    payments,
  };
}

const PAYMENT_MESSAGES: Record<PaymentProblem, { field: string; message: string }> = {
  method_inactive: { field: 'methodId', message: 'This payment method is switched off' },
  reference_required: { field: 'reference', message: 'Enter the transaction reference' },
  reference_not_taken: { field: 'reference', message: 'Cash and credit payments take no reference' },
  payer_not_taken: { field: 'payer', message: 'Cash and credit payments take no payer' },
  tendered_not_cash: { field: 'tendered', message: 'Only cash is tendered' },
  tendered_too_little: { field: 'tendered', message: 'Less than the amount paid in cash' },
};

/** The lines of a sale or a dispensing order (#113), as far as their units and prescription items go. */
interface UnitLines {
  lines: readonly { unitId: string; quantity: number; prescriptionItemId: string | null }[];
}

/** The units of the lines, each sellable at a price in force. */
export async function pricedUnits(tx: Queryable, input: UnitLines): Promise<{ unit: SaleUnitRef; price: string }[]> {
  const units = new Map(
    (
      await saleUnitsByIds(
        tx,
        input.lines.map((line) => line.unitId),
      )
    ).map((u) => [u.unitId, u]),
  );
  const productIds = [...new Set([...units.values()].map((unit) => unit.productId))];
  const prices = new Map(
    (await findCurrentUnitPrices(tx, productIds)).map((price) => [price.unitId, Money.of(price.price).toFixed()]),
  );
  return input.lines.map((line, index) => {
    const unit = units.get(line.unitId);
    if (!unit) throw new NotFoundError('No such unit', { line: index, unitId: line.unitId });
    const price = prices.get(unit.unitId);
    switch (lineProblem(unit, price, line.prescriptionItemId !== null)) {
      case 'unit_not_sellable':
        throw new AppError('UNIT_NOT_SELLABLE', `${unit.brandName} is not sold by the ${unit.nameEn}`, {
          line: index,
          unitId: unit.unitId,
        });
      case 'prescription_required':
        throw new AppError('PRESCRIPTION_REQUIRED', `${unit.brandName} is dispensed on a prescription`, {
          line: index,
          productClass: unit.productClass,
        });
      case 'price_missing':
        throw new AppError('PRICE_MISSING', `${unit.brandName} has no price for the ${unit.nameEn}`, {
          line: index,
          unitId: unit.unitId,
        });
      default:
        return { unit, price: price as string };
    }
  });
}

/** The lines that give items of the prescription, as dispensing takes them. */
export function dispensingLines(input: UnitLines, units: readonly { unit: SaleUnitRef }[]): DispensingLine[] {
  return input.lines.flatMap((line, index) => {
    const { unit } = units[index]!;
    return line.prescriptionItemId === null
      ? []
      : [
          {
            line: index,
            productId: unit.productId,
            genericId: unit.genericId,
            productClass: unit.productClass,
            baseQuantity: line.quantity * unit.factor,
            itemId: line.prescriptionItemId,
          },
        ];
  });
}

/**
 * A sale that pays a dispensing order (#113): the order's lines and prescription, verified by the pharmacist who
 * verified the order. `claim` runs in the sale's transaction once its key is new, and refuses an order no longer
 * payable; `settle` marks it paid by the sale.
 */
export interface OrderPayment {
  number: string;
  verification: Verification | null;
  claim(tx: Queryable): Promise<void>;
  settle(tx: Queryable, saleId: string): Promise<void>;
}

/** The payment methods, each able to take its payment. */
async function payingMethods(tx: Queryable, input: CompleteSaleRequest): Promise<PaymentMethod[]> {
  return Promise.all(
    input.payments.map(async (payment, index) => {
      const method = await findPaymentMethod(tx, payment.methodId);
      if (!method) throw fieldError(['payments', index, 'methodId'], 'No such payment method');
      const enough = payment.tendered === null || changeDue(payment.amount, payment.tendered) !== null;
      const problem = paymentProblem(method, payment, enough);
      if (problem) {
        const { field, message } = PAYMENT_MESSAGES[problem];
        throw fieldError(['payments', index, field], message);
      }
      return method;
    }),
  );
}

/** A sale's request: one made at the counter, or a paper sale entered afterwards (#164). */
export type SaleInput = CompleteSaleRequest & { lateEntry?: LateEntry };

const paperSlipEntered = (number: string) =>
  new AppError('PAPER_SLIP_ENTERED', 'This paper slip was already entered', { number });

/**
 * A late entry's real time must be in the past and within `pos.late_entry_days` of now, and its slip new at the
 * branch (#164).
 */
async function checkLateEntry(tx: Queryable, branchId: string, lateEntry: LateEntry, now = new Date()): Promise<void> {
  const maxDays = await readSetting(tx, 'pos.late_entry_days', branchId);
  const reason = lateEntryProblem(new Date(lateEntry.occurredAt), now, maxDays);
  if (reason) {
    throw new AppError('LATE_ENTRY_TIME', `The paper sale's time is refused (${reason})`, { reason, maxDays });
  }
  const earlier = await findSaleBySlip(tx, branchId, lateEntry.paperSlip);
  if (earlier) throw paperSlipEntered(earlier.number);
}

/** Two entries of one slip racing: the second meets the unique index and is refused like the first check would. */
async function refuseSlipRace(db: Queryable, branchId: string, input: SaleInput, error: unknown): Promise<never> {
  const failure = error as { code?: string; constraint?: string };
  if (input.lateEntry && failure.code === '23505' && failure.constraint === 'sale_paper_slip_idx') {
    const earlier = await findSaleBySlip(db, branchId, input.lateEntry.paperSlip);
    if (earlier) throw paperSlipEntered(earlier.number);
  }
  throw error;
}

/**
 * Use case: complete a sale (#87, Phase 1 §5.2) in one transaction: the seller's open shift, the lines at the prices
 * in force with their tax, stock by FEFO (a chosen lot needs inventory.fefo_override unless FEFO would pick it), the
 * `sale` movements at lot cost and the same lots on the lines, the payments adding up to the total, the cash into
 * the shift's drawer, a number and an audit event. Sent again with the same idempotency key, it returns the sale it
 * made (`replayed`); another request with that key is refused.
 *
 * Discounts (#89): a line's own and the sale's, spread over the lines. Above the seller's limit a second user
 * approves them (`approveDiscount`), recorded with the sale. A discounted line below its stock's cost is refused
 * unless pos.allow_below_cost is on.
 *
 * Paying a dispensing order (#113) completes a sale the same way, from the order's lines, verified when the order was
 * (`order`); without one, a sale that dispenses a prescription is refused where the counter works in two steps.
 *
 * A late entry (#164) is a paper sale completed the same way in the enterer's shift, dated on the day it really
 * happened, or the first open day after it when that day is closed. It never dispenses a prescription.
 */
export async function completeSale(
  db: Queryable,
  context: SaleContext,
  actor: SaleActor,
  branchId: string,
  input: SaleInput,
  order?: OrderPayment,
): Promise<{ sale: Sale; replayed: boolean }> {
  if (input.lateEntry && (input.prescriptionId !== null || order)) {
    throw new Error('A late entry dispenses no prescription');
  }
  const requestHash = fingerprint(input);
  const withCost = actor.permissions.includes('costs.view');
  const withAllergyCheck = seesPatients(actor.permissions);
  const limit = await discountLimit(db, actor.userId);
  const approval = await approveDiscount(db, context, actor, branchId, input, limit);
  const verification = order ? order.verification : await verifyDispensing(db, context, actor, branchId, input);
  const references = referenceClaims(input);
  // A sale this key already made took its references: it is returned below, not refused.
  const referenceApproval = (await findSaleByKey(db, input.idempotencyKey))
    ? null
    : await approveReferenceReuse(
        db,
        { ...context, requesterId: actor.userId, branchId },
        references,
        input.referenceApproval,
      );
  const lateEntry = input.lateEntry ?? null;
  return withTransaction(db, async (tx) => {
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const earlier = await findSaleByKey(tx, input.idempotencyKey);
    if (earlier) {
      if (earlier.requestHash !== requestHash || earlier.branchId !== branchId) {
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This key was used for another sale', { number: earlier.number });
      }
      return { sale: await getSale(tx, branchId, earlier.id, withCost, withAllergyCheck), replayed: true };
    }

    if (lateEntry) await checkLateEntry(tx, branchId, lateEntry);
    await order?.claim(tx);
    const shift = await requireOpenShift(tx, branchId, actor.userId);
    const branch = await branchOf(tx, branchId);
    // A late entry is dated on the day it happened, or the first open day after it (#164).
    const today = await postingDate(tx, branch, lateEntry ? new Date(lateEntry.occurredAt) : undefined);
    // A line applies its product's tax category in force on the business date (#129).
    const listed = await pricedUnits(tx, input);
    const categories = await taxCategoriesOn(tx, [...new Set(listed.map(({ unit }) => unit.productId))], today);
    const priced = listed.map((entry) => ({
      ...entry,
      unit: { ...entry.unit, taxCategory: categories.get(entry.unit.productId) ?? entry.unit.taxCategory },
    }));
    const prescription =
      input.prescriptionId === null
        ? null
        : await dispense(tx, { prescriptionId: input.prescriptionId, today, lines: dispensingLines(input, priced) });
    // Only a sale this key already made skips the verification, and it was returned above.
    if (prescription && !verification) throw new Error('A sale that dispenses a prescription is verified first');
    // A dispensing order's allergies were checked when it was verified; a sale at the counter checks them now (#160).
    const allergy =
      prescription && !order
        ? await checkAllergies(tx, {
            patientId: prescription.patientId,
            products: priced.map(({ unit }) => unit),
            input: input.allergyCheck,
            disclose: withAllergyCheck,
          })
        : null;
    const methods = await payingMethods(tx, input);

    const vat = await salesTaxOn(tx, today);
    const paysCash = methods.some((method) => method.kind === 'cash');
    const cashRounding = paysCash ? await readSetting(tx, 'pos.cash_rounding', branchId) : null;
    const taxRates = priced.map(({ unit }) => saleTaxRate(unit.taxCategory, vat));
    const totals = discountedTotals(
      input,
      priced.map(({ price }) => price),
      taxRates,
      cashRounding,
    );
    if (!withinDiscountLimit(totals, limit)) {
      // The prices can change between the approval and here: the approver's limit must still cover the discount.
      if (!approval || !withinDiscountLimit(totals, await discountLimit(tx, approval.approverId))) {
        throw discountApprovalRequired(totals, limit);
      }
    }
    const balance = paymentBalance(
      totals.total,
      input.payments.map((payment) => payment.amount),
    );
    if (!balance.balanced) {
      throw new AppError('PAYMENT_MISMATCH', 'The payments do not add up to the total', {
        total: totals.total.toFixed(),
        paid: balance.paid.toFixed(),
      });
    }

    const credit = Money.sum(
      input.payments.filter((_, index) => methods[index]!.kind === 'credit').map((payment) => Money.of(payment.amount)),
    );
    const customer = await takeCredit(tx, input.customerId, credit);

    const [saleId, ...lineIds] = (await newIds(tx, input.lines.length + 1)) as [string, ...string[]];
    const allocated = await allocateStockLines(tx, actor, {
      branchId,
      today,
      docType: SALE,
      docId: saleId,
      chosenField: 'lot',
      lines: input.lines.map((line, index) => ({
        productId: priced[index]!.unit.productId,
        quantity: line.quantity * priced[index]!.unit.factor,
        chosen: line.lot,
      })),
    });
    if (totals.discountTotal.isPositive() && !(await readSetting(tx, 'pos.allow_below_cost', branchId))) {
      const below = lineBelowCost(
        totals.lines.map((line, index) => ({ ...line, lots: allocated[index]!.allocations })),
      );
      if (below !== null) {
        throw new AppError('BELOW_COST', `The discount takes line ${below + 1} below what it cost`, { line: below });
      }
    }

    const lines: NewSaleLine[] = input.lines.map((line, index) => {
      const { unit, price } = priced[index]!;
      return {
        id: lineIds[index]!,
        lineNo: index + 1,
        productId: unit.productId,
        unitId: unit.unitId,
        quantity: line.quantity,
        baseQuantity: line.quantity * unit.factor,
        unitPrice: price,
        taxCategory: unit.taxCategory,
        taxRate: Money.of(taxRates[index]!).toFixed(),
        taxAmount: totals.lines[index]!.taxAmount.toFixed(),
        discount: totals.lines[index]!.discount.toFixed(),
        saleDiscount: totals.lines[index]!.saleDiscount.toFixed(),
        lineTotal: totals.lines[index]!.lineTotal.toFixed(),
        fefoOverrideReason: allocated[index]!.overridden ? (line.lot?.reason.trim() ?? null) : null,
        prescriptionItemId: line.prescriptionItemId,
      };
    });
    const lots: NewSaleLineLot[] = allocated.flatMap(({ allocations }, index) =>
      allocations.map((allocation) => ({
        saleLineId: lineIds[index]!,
        lotId: allocation.lotId,
        locationId: allocation.locationId,
        baseQuantity: allocation.quantity,
        unitCost: allocation.unitCost,
      })),
    );
    const payments = input.payments.map((payment) => ({
      methodId: payment.methodId,
      amount: Money.of(payment.amount).toFixed(),
      reference: payment.reference,
      payer: payment.payer,
      tendered: payment.tendered === null ? null : Money.of(payment.tendered).toFixed(),
      change: payment.tendered === null ? null : (changeDue(payment.amount, payment.tendered) as Money).toFixed(),
    }));

    const { number } = await nextDocumentNumber(tx, { branch, docType: SALE, businessDate: today });
    const discount = {
      discountTotal: totals.discountTotal.toFixed(),
      discountPercent: discountPercent(totals),
      saleDiscount: input.discount ?? null,
    };
    const approvalId = approval
      ? await recordApproval(tx, approval, {
          requesterId: actor.userId,
          branchId,
          subject: { type: 'sale', id: saleId },
          details: { number, ...discount },
          ip: actor.ip,
        })
      : null;
    const verificationApprovalId = verification?.approval
      ? await recordApproval(tx, verification.approval, {
          requesterId: actor.userId,
          branchId,
          subject: { type: 'sale', id: saleId },
          details: { number, prescription: prescription?.number },
          ip: actor.ip,
        })
      : null;
    await insertSale(
      tx,
      {
        id: saleId,
        number,
        branchId,
        shiftId: shift.id,
        businessDate: today,
        subtotal: totals.subtotal.toFixed(),
        taxTotal: totals.taxTotal.toFixed(),
        rounding: totals.rounding.toFixed(),
        total: totals.total.toFixed(),
        discountTotal: discount.discountTotal,
        discountApprovalId: approvalId,
        customerId: customer?.id ?? null,
        prescriptionId: prescription?.id ?? null,
        verifiedBy: prescription ? verification!.verifierId : null,
        verificationApprovalId,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        userId: actor.userId,
        lateEntry,
      },
      lines,
      lots,
      payments,
    );
    if (allergy) {
      await recordAllergyCheck(tx, allergy, { branchId, saleId, checkedBy: verification!.verifierId });
    }
    await claimReferences(
      tx,
      references,
      { type: 'sale', id: saleId, number },
      { approval: referenceApproval, requesterId: actor.userId, branchId, ip: actor.ip },
    );
    await order?.settle(tx, saleId);
    await (context.issuer ?? internalReceiptIssuer).issue(tx, { id: saleId, number, total: totals.total.toFixed() });
    await postMovements(
      tx,
      lots.map((lot) => ({
        branchId,
        lotId: lot.lotId,
        locationId: lot.locationId,
        qtyDelta: -lot.baseQuantity,
        movementType: 'sale',
        unitCost: lot.unitCost,
        docType: SALE,
        docId: saleId,
        docLineId: lot.saleLineId,
        businessDate: today,
      })),
      actor.userId,
    );
    const cash = Money.sum(
      input.payments.filter((_, index) => methods[index]!.kind === 'cash').map((payment) => Money.of(payment.amount)),
    );
    await recordShiftCash(tx, {
      shiftId: shift.id,
      kind: 'sale',
      amount: cash,
      docType: SALE,
      docId: saleId,
      userId: actor.userId,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'sale.completed',
      entityId: saleId,
      data: {
        number,
        shiftId: shift.id,
        total: totals.total.toFixed(),
        lines: lines.length,
        ...(totals.discountTotal.isPositive() ? { ...discount, approvalId } : {}),
        ...(customer ? { customer: customer.code } : {}),
        ...(prescription
          ? { prescription: prescription.number, verifiedBy: verification!.verifierId, verificationApprovalId }
          : {}),
        ...(allergy ? allergyAudit(allergy) : {}),
        ...(order ? { dispensingOrder: order.number } : {}),
        ...(lateEntry ? { lateEntry } : {}),
        payments: payments.map((payment, index) => ({ method: methods[index]!.code, amount: payment.amount })),
      },
    });
    return { sale: await getSale(tx, branchId, saleId, withCost, withAllergyCheck), replayed: false };
  }).catch((error: unknown) => refuseSlipRace(db, branchId, input, error));
}
