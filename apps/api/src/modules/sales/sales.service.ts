import { createHash } from 'node:crypto';
import {
  businessDate,
  changeDue,
  Money,
  paymentBalance,
  saleTaxRate,
  saleTotals,
  type CompleteSaleRequest,
  type PaymentMethod,
  type Sale,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { saleUnitsByIds, type SaleUnitRef } from '../catalogue/index.js';
import { findPaymentMethod } from '../finance/index.js';
import { allocateStockLines, postMovements } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, isVatRegistered, type BranchRow } from '../organization/index.js';
import { findCurrentUnitPrices } from '../pricing/index.js';
import { readSetting } from '../settings/index.js';
import { recordShiftCash, requireOpenShift } from '../shifts/index.js';
import { lineProblem, paymentProblem, type PaymentProblem } from './sale.policy.js';
import {
  findSaleByKey,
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

/** The request's fingerprint: the same idempotency key with another request is refused. */
const fingerprint = (input: CompleteSaleRequest) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** Use case: one sale of the branch; lot costs only with costs.view. */
export async function getSale(db: Queryable, branchId: string, saleId: string, withCost: boolean): Promise<Sale> {
  const header = await findSaleHeader(db, branchId, saleId);
  if (!header) throw new NotFoundError('No such sale', { id: saleId });
  const [lines, lots, payments] = await Promise.all([
    findSaleLines(db, saleId),
    findSaleLineLots(db, saleId),
    findSalePayments(db, saleId),
  ]);
  const change = Money.sum(payments.map((payment) => Money.of(payment.change ?? '0')));
  return {
    ...header,
    change: change.toFixed(),
    lines: lines.map(({ id, ...line }) => ({
      ...line,
      lots: lots
        .filter((lot) => lot.saleLineId === id)
        .map(({ saleLineId: _line, ...lot }) => ({ ...lot, unitCost: withCost ? lot.unitCost : null })),
    })),
    payments,
  };
}

const PAYMENT_MESSAGES: Record<PaymentProblem, { field: string; message: string }> = {
  method_inactive: { field: 'methodId', message: 'This payment method is switched off' },
  credit_not_offered: { field: 'methodId', message: 'Customer credit is not taken at the counter yet' },
  reference_required: { field: 'reference', message: 'Enter the transaction reference' },
  tendered_not_cash: { field: 'tendered', message: 'Only cash is tendered' },
  tendered_too_little: { field: 'tendered', message: 'Less than the amount paid in cash' },
};

/** The units of the lines, each sellable at a price in force. */
async function pricedUnits(tx: Queryable, input: CompleteSaleRequest): Promise<{ unit: SaleUnitRef; price: string }[]> {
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
    switch (lineProblem(unit, price)) {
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

/**
 * Use case: complete a sale (#87, Phase 1 §5.2) in one transaction: the seller's open shift, the lines at the prices
 * in force with their tax, stock by FEFO (a chosen lot needs inventory.fefo_override unless FEFO would pick it), the
 * `sale` movements at lot cost and the same lots on the lines, the payments adding up to the total, the cash into
 * the shift's drawer, a number and an audit event. Sent again with the same idempotency key, it returns the sale it
 * made (`replayed`); another request with that key is refused.
 */
export async function completeSale(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  input: CompleteSaleRequest,
): Promise<{ sale: Sale; replayed: boolean }> {
  const requestHash = fingerprint(input);
  const withCost = actor.permissions.includes('costs.view');
  return withTransaction(db, async (tx) => {
    await lockIdempotencyKey(tx, input.idempotencyKey);
    const earlier = await findSaleByKey(tx, input.idempotencyKey);
    if (earlier) {
      if (earlier.requestHash !== requestHash || earlier.branchId !== branchId) {
        throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This key was used for another sale', { number: earlier.number });
      }
      return { sale: await getSale(tx, branchId, earlier.id, withCost), replayed: true };
    }

    const shift = await requireOpenShift(tx, branchId, actor.userId);
    const branch = await branchOf(tx, branchId);
    const today = businessDate(new Date(), branch.timeZone);
    const priced = await pricedUnits(tx, input);
    const methods = await payingMethods(tx, input);

    const vat = {
      vatRegistered: await isVatRegistered(tx),
      vatRatePercent: await readSetting(tx, 'tax.vat_rate_percent', branchId),
    };
    const paysCash = methods.some((method) => method.kind === 'cash');
    const cashRounding = paysCash ? await readSetting(tx, 'pos.cash_rounding', branchId) : null;
    const taxRates = priced.map(({ unit }) => saleTaxRate(unit.taxCategory, vat));
    const totals = saleTotals(
      input.lines.map((line, index) => ({
        unitPrice: priced[index]!.price,
        quantity: line.quantity,
        taxRate: taxRates[index]!,
      })),
      cashRounding,
    );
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
        lineTotal: totals.lines[index]!.lineTotal.toFixed(),
        fefoOverrideReason: allocated[index]!.overridden ? (line.lot?.reason.trim() ?? null) : null,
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
      tendered: payment.tendered === null ? null : Money.of(payment.tendered).toFixed(),
      change: payment.tendered === null ? null : (changeDue(payment.amount, payment.tendered) as Money).toFixed(),
    }));

    const { number } = await nextDocumentNumber(tx, { branch, docType: SALE, businessDate: today });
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
        idempotencyKey: input.idempotencyKey,
        requestHash,
        userId: actor.userId,
      },
      lines,
      lots,
      payments,
    );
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
        payments: payments.map((payment, index) => ({ method: methods[index]!.code, amount: payment.amount })),
      },
    });
    return { sale: await getSale(tx, branchId, saleId, withCost), replayed: false };
  });
}
