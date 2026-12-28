import {
  addDays,
  businessDate,
  type CreateSupplierCreditNoteRequest,
  type CreateSupplierPaymentRequest,
  Money,
  type PayablesQuery,
  type PayablesResponse,
  type SupplierCreditNote,
  type SupplierCreditNoteListResponse,
  type SupplierCreditNoteQuery,
  type SupplierInvoice,
  type SupplierInvoiceListResponse,
  type SupplierInvoiceQuery,
  type SupplierInvoiceSummary,
  type SupplierPayment,
  type SupplierPaymentListResponse,
  type SupplierPaymentQuery,
  type SupplierPaymentSummary,
  type VoidPayableDocumentRequest,
} from '@pms/shared';
import { findKeyedDocument, replayedDocument, requestHash } from '../../db/idempotency.js';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import type { ApprovalClient } from '../approvals/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { approveReferenceReuse, claimReferences, paidScope } from '../finance/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findClosedThrough, type BranchRow, postingDate } from '../organization/index.js';
import { readSettings } from '../settings/index.js';
import { withholdingRuleOn } from '../tax/index.js';
import { findSupplier } from '../suppliers/index.js';
import {
  ageing,
  assertCanVoid,
  checkAllocations,
  daysOverdue,
  dueDate,
  invoiceStatus,
  type InvoiceToSettle,
  dueSoon,
  openBalance,
  planPayment,
  returnCredit,
} from './payables.policy.js';
import {
  findCreditNote,
  findCreditNotes,
  findInvoice,
  findInvoicePayments,
  findInvoices,
  findPayment,
  findPaymentAllocations,
  findPayments,
  findUnpaidInvoices,
  insertCreditNote,
  insertInvoice,
  insertPayment,
  type InvoiceRow,
  type PaymentRow,
  lockInvoices,
  lockReceiptInvoices,
  markVoided,
} from './payables.repository.js';

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/** A date a person entered for a document: today when left out, never later than today. */
function documentDate(entered: string | null, today: string, closedThrough: string | null, field: string): string {
  if (entered === null) return today;
  if (entered > today) throw fieldError('The date cannot be in the future', [field]);
  // A closed business day takes no more documents (#94).
  if (closedThrough !== null && entered <= closedThrough) {
    throw fieldError(`The business day ${entered} is closed: date it after ${closedThrough}`, [field]);
  }
  return entered;
}

function summaryOf(row: InvoiceRow, today: string): SupplierInvoiceSummary {
  return {
    id: row.id,
    supplier: row.supplier,
    goodsReceipt: row.goodsReceipt,
    invoiceNo: row.invoiceNo,
    invoiceDate: row.invoiceDate,
    dueDate: row.dueDate,
    subtotal: row.subtotal,
    taxAmount: row.taxAmount,
    amount: row.amount,
    paid: row.paid,
    credited: row.credited,
    open: openBalance(row).toFixed(2),
    status: invoiceStatus(row),
    daysOverdue: daysOverdue(row, today),
  };
}

/**
 * Port for purchasing: the supplier invoice of a goods receipt, recorded in the transaction that posts it. It falls
 * due after the supplier's payment terms. A receipt of bonus stock only (nothing to pay) records no invoice.
 */
export async function recordSupplierInvoice(
  tx: Queryable,
  actor: AuditActor,
  receipt: {
    branchId: string;
    supplierId: string;
    goodsReceiptId: string;
    goodsReceiptNumber: string;
    invoiceNo: string;
    invoiceDate: string;
    subtotal: string;
    taxAmount: string;
  },
): Promise<string | null> {
  const amount = Money.of(receipt.subtotal).plus(Money.of(receipt.taxAmount));
  if (!amount.isPositive()) return null;
  const supplier = await findSupplier(tx, receipt.supplierId);
  if (!supplier) throw new Error(`Supplier ${receipt.supplierId} does not exist`);
  const due = dueDate(receipt.invoiceDate, supplier.paymentTermsDays);
  const id = await insertInvoice(tx, {
    ...receipt,
    dueDate: due,
    amount: amount.toFixed(2),
    userId: actor.userId,
  });
  await recordAuditEvent(tx, {
    actor,
    action: 'supplier_invoice.recorded',
    entityId: id,
    data: {
      supplierId: receipt.supplierId,
      invoiceNo: receipt.invoiceNo,
      goodsReceipt: receipt.goodsReceiptNumber,
      amount: amount.toFixed(2),
      taxAmount: receipt.taxAmount,
      dueDate: due,
    },
  });
  return id;
}

/** Goods going back to the supplier, at cost, by the receipt they came on. */
export interface ReturnedGoods {
  goodsReceiptId: string;
  /** Cost of the goods, before VAT. */
  cost: string;
}

/**
 * Port for purchasing (#68): what a return to the supplier is worth on the invoices its goods were bought on, and,
 * with `requestCredit`, a credit note (SCN) on each, linked to the return, up to what is still open there. In the
 * transaction that posts the return. Returns what the supplier owes for the goods (VAT included) and what was
 * credited; the difference is the pharmacy's to settle with the supplier.
 */
export async function creditSupplierReturn(
  tx: Queryable,
  actor: AuditActor,
  supplierReturn: {
    id: string;
    number: string;
    branchId: string;
    supplierId: string;
    businessDate: string;
    supplierReference: string | null;
    requestCredit: boolean;
    goods: readonly ReturnedGoods[];
  },
): Promise<{ due: Money; credited: Money }> {
  const costs = new Map<string, Money>();
  for (const line of supplierReturn.goods) {
    costs.set(line.goodsReceiptId, (costs.get(line.goodsReceiptId) ?? Money.zero).plus(Money.of(line.cost)));
  }
  const invoices = await lockReceiptInvoices(tx, supplierReturn.branchId, [...costs.keys()]);
  const invoiceOf = new Map(invoices.map((invoice) => [invoice.goodsReceipt.id, invoice]));
  let due = Money.zero;
  let credited = Money.zero;
  let branch: BranchRow | undefined;
  for (const [receiptId, cost] of costs) {
    const invoice = invoiceOf.get(receiptId);
    if (!invoice) {
      due = due.plus(cost.round());
      continue;
    }
    if (invoice.supplier.id !== supplierReturn.supplierId) {
      throw new Error(`Invoice ${invoice.id} is not the supplier's ${supplierReturn.supplierId}`);
    }
    const credit = returnCredit(cost, invoice, openBalance(invoice));
    due = due.plus(credit.due);
    if (!supplierReturn.requestCredit || credit.amount.isZero()) continue;
    branch ??= await branchOf(tx, supplierReturn.branchId);
    const { number } = await nextDocumentNumber(tx, {
      branch,
      docType: 'SCN',
      businessDate: supplierReturn.businessDate,
    });
    const reason = `Return to supplier ${supplierReturn.number}`;
    const noteId = await insertCreditNote(tx, {
      number,
      branchId: supplierReturn.branchId,
      supplierId: supplierReturn.supplierId,
      invoiceId: invoice.id,
      supplierReference: supplierReturn.supplierReference,
      noteDate: supplierReturn.businessDate,
      amount: credit.amount.toFixed(2),
      taxAmount: credit.taxAmount.toFixed(2),
      reason,
      supplierReturnId: supplierReturn.id,
      userId: actor.userId,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_credit_note.posted',
      entityId: noteId,
      data: {
        number,
        supplierId: supplierReturn.supplierId,
        invoiceId: invoice.id,
        amount: credit.amount.toFixed(2),
        taxAmount: credit.taxAmount.toFixed(2),
        reason,
      },
    });
    credited = credited.plus(credit.amount);
  }
  return { due, credited };
}

/** Use case: the branch's supplier invoices, unpaid by default, the earliest due first. */
export async function listSupplierInvoices(
  db: Queryable,
  branchId: string,
  query: SupplierInvoiceQuery,
  now = new Date(),
): Promise<SupplierInvoiceListResponse> {
  const today = businessDate(now, (await branchOf(db, branchId)).timeZone);
  const { invoices, total } = await findInvoices(db, branchId, query);
  return { invoices: invoices.map((row) => summaryOf(row, today)), total };
}

/** Use case: one invoice with the payments and credit notes that settled it. */
export async function getSupplierInvoice(
  db: Queryable,
  branchId: string,
  invoiceId: string,
  now = new Date(),
): Promise<SupplierInvoice> {
  const row = await findInvoice(db, branchId, invoiceId);
  if (!row) throw new NotFoundError('No such supplier invoice', { id: invoiceId });
  const today = businessDate(now, (await branchOf(db, branchId)).timeZone);
  const [payments, { creditNotes }] = await Promise.all([
    findInvoicePayments(db, invoiceId),
    findCreditNotes(db, branchId, { invoiceId, page: 1, pageSize: 200 }),
  ]);
  return { ...summaryOf(row, today), payments, creditNotes, createdAt: row.createdAt };
}

/** Use case: what is owed to each supplier, by age on a date (today by default). */
export async function getPayables(
  db: Queryable,
  branchId: string,
  query: PayablesQuery,
  now = new Date(),
): Promise<PayablesResponse> {
  const branch = await branchOf(db, branchId);
  const asOf = query.asOf ?? businessDate(now, branch.timeZone);
  const [invoices, settings] = await Promise.all([findUnpaidInvoices(db, branchId), readSettings(db, branchId)]);
  const { suppliers, totals } = ageing(
    invoices.map((row) => ({ supplierId: row.supplier.id, dueDate: row.dueDate, open: openBalance(row) })),
    asOf,
  );
  const supplierById = new Map(invoices.map((row) => [row.supplier.id, row.supplier]));
  const amounts = (bucket: typeof totals) => ({
    current: bucket.current.toFixed(2),
    days1To30: bucket.days1To30.toFixed(2),
    days31To60: bucket.days31To60.toFixed(2),
    days61To90: bucket.days61To90.toFixed(2),
    over90: bucket.over90.toFixed(2),
    total: bucket.total.toFixed(2),
  });
  return {
    asOf,
    suppliers: [...suppliers.entries()]
      .map(([supplierId, bucket]) => ({
        supplier: supplierById.get(supplierId) as PayablesResponse['suppliers'][number]['supplier'],
        invoices: bucket.invoices,
        ...amounts(bucket),
      }))
      .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name) || a.supplier.code.localeCompare(b.supplier.code)),
    totals: amounts(totals),
    withholding: {
      enabled: settings['payables.withholding_enabled'],
      ...(await withholdingRuleOn(db, asOf)),
    },
  };
}

/**
 * Use case: what the dashboard shows of the payables (#139): what is overdue today and what falls due this week,
 * from the same open balances as the payables report.
 */
export async function getPayablesDue(
  db: Queryable,
  branchId: string,
  now = new Date(),
): Promise<{
  through: string;
  overdue: { count: number; amount: string };
  dueThisWeek: { count: number; amount: string };
}> {
  const asOf = businessDate(now, (await branchOf(db, branchId)).timeZone);
  const through = addDays(asOf, 6);
  const invoices = await findUnpaidInvoices(db, branchId);
  const { overdue, dueThisWeek } = dueSoon(
    invoices.map((row) => ({ supplierId: row.supplier.id, dueDate: row.dueDate, open: openBalance(row) })),
    asOf,
    through,
  );
  const figure = (counted: typeof overdue) => ({ count: counted.count, amount: counted.amount.toFixed(2) });
  return { through, overdue: figure(overdue), dueThisWeek: figure(dueThisWeek) };
}

// Payments

const paidOf = (row: PaymentRow) => Money.of(row.amount).minus(Money.of(row.withholdingAmount)).toFixed(2);

function paymentSummaryOf(row: PaymentRow): SupplierPaymentSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    supplier: row.supplier,
    paymentDate: row.paymentDate,
    method: row.method,
    reference: row.reference,
    amount: row.amount,
    withholdingAmount: row.withholdingAmount,
    paidAmount: paidOf(row),
    invoices: row.invoices,
    createdAt: row.createdAt,
  };
}

/** Use case: one payment of the branch, with the invoices it settled. */
export async function getSupplierPayment(db: Queryable, branchId: string, paymentId: string): Promise<SupplierPayment> {
  const row = await findPayment(db, branchId, paymentId);
  if (!row) throw new NotFoundError('No such supplier payment', { id: paymentId });
  const { invoices, ...summary } = paymentSummaryOf(row);
  return {
    ...summary,
    withholdingRate: row.withholdingRate,
    notes: row.notes,
    allocations: invoices > 0 ? await findPaymentAllocations(db, paymentId) : [],
    createdBy: row.createdBy,
    voidReason: row.voidReason,
    voidedAt: row.voidedAt,
  };
}

/** Use case: the branch's payments, the latest first. */
export async function listSupplierPayments(
  db: Queryable,
  branchId: string,
  query: SupplierPaymentQuery,
): Promise<SupplierPaymentListResponse> {
  const { payments, total } = await findPayments(db, branchId, query);
  return { payments: payments.map(paymentSummaryOf), total };
}

/** Reads and locks the invoices a document settles, by id. */
async function invoicesToSettle(tx: Queryable, branchId: string, ids: readonly string[]) {
  const rows = await lockInvoices(tx, branchId, ids);
  return new Map<string, InvoiceToSettle>(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        supplierId: row.supplier.id,
        subtotal: row.subtotal,
        amount: row.amount,
        paid: row.paid,
        credited: row.credited,
      },
    ]),
  );
}

/**
 * Use case: pay a supplier (FR-PUR-4), settling one or more of its invoices in one transaction. With `withhold`,
 * the rate in force is withheld on invoices that reach the threshold, and only the rest is paid to the supplier.
 * Sent again with the same idempotency key, it returns the payment it made (`replayed`); another request with that
 * key is refused (#186).
 */
export async function createSupplierPayment(
  db: Queryable,
  context: { limiter: AttemptLimiter; client: ApprovalClient },
  actor: AuditActor,
  branchId: string,
  input: CreateSupplierPaymentRequest,
  now = new Date(),
): Promise<{ payment: SupplierPayment; replayed: boolean }> {
  const hash = requestHash(input);
  // The cheque number or transaction id is taken once per method (#122); cash has none to take.
  const references =
    input.method === 'cash' || input.reference === null
      ? []
      : [{ scope: paidScope(input.method), reference: input.reference, path: ['reference'] }];
  // A payment this key already made took its reference: it is returned below, not refused.
  const referenceApproval = (await findKeyedDocument(db, 'supplier_payment', input.idempotencyKey))
    ? null
    : await approveReferenceReuse(
        db,
        { ...context, requesterId: actor.userId as string, branchId },
        references,
        input.referenceApproval,
      );
  const { id, replayed } = await withTransaction(db, async (tx) => {
    const earlier = await replayedDocument(tx, 'supplier_payment', input.idempotencyKey, hash, branchId);
    if (earlier) return { id: earlier, replayed: true };
    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch, now);
    const paymentDate = documentDate(input.paymentDate, today, await findClosedThrough(tx, branch.id), 'paymentDate');
    const supplier = await findSupplier(tx, input.supplierId);
    if (!supplier) throw fieldError('No such supplier', ['supplierId']);
    const settings = await readSettings(tx, branchId);
    if (input.withhold && !settings['payables.withholding_enabled']) {
      throw fieldError('Withholding on purchases is not switched on in the settings', ['withhold']);
    }

    const invoices = await invoicesToSettle(
      tx,
      branchId,
      input.allocations.map((allocation) => allocation.invoiceId),
    );
    const problem = checkAllocations(
      input.supplierId,
      input.allocations.map((allocation, index) => ({ ...allocation, index })),
      invoices,
    );
    if (problem?.kind === 'unknown_invoice') {
      throw fieldError('No such supplier invoice at this branch', ['allocations', problem.index, 'invoiceId']);
    }
    if (problem?.kind === 'other_supplier') {
      throw fieldError('The invoice is from another supplier', ['allocations', problem.index, 'invoiceId']);
    }
    if (problem?.kind === 'exceeds_open') {
      throw new AppError('INVOICE_BALANCE_EXCEEDED', 'The payment settles more than is open on an invoice', {
        invoiceId: input.allocations[problem.index]?.invoiceId,
        open: problem.open,
      });
    }

    // The rate and threshold in force on the payment date (#129).
    const rule = input.withhold ? await withholdingRuleOn(tx, paymentDate) : null;
    const plan = planPayment(input.allocations, invoices, rule);
    const withheld = plan.withholding.isPositive();
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'SPY', businessDate: today });
    const paymentId = await insertPayment(tx, {
      number,
      branchId,
      supplierId: input.supplierId,
      paymentDate,
      method: input.method,
      reference: input.reference,
      notes: input.notes,
      amount: plan.amount.toFixed(2),
      withholdingAmount: plan.withholding.toFixed(2),
      withholdingRate: withheld && rule ? rule.ratePercent : null,
      userId: actor.userId,
      idempotencyKey: input.idempotencyKey,
      requestHash: hash,
      allocations: plan.allocations.map((allocation) => ({
        invoiceId: allocation.invoiceId,
        amount: allocation.amount.toFixed(2),
        withholdingAmount: allocation.withholding.toFixed(2),
      })),
    });
    await claimReferences(
      tx,
      references,
      { type: 'supplier_payment', id: paymentId, number },
      { approval: referenceApproval, requesterId: actor.userId as string, branchId, ip: actor.ip },
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_payment.posted',
      entityId: paymentId,
      data: {
        number,
        supplierId: input.supplierId,
        paymentDate,
        method: input.method,
        amount: plan.amount.toFixed(2),
        withholdingAmount: plan.withholding.toFixed(2),
        withholdingRate: withheld && rule ? rule.ratePercent : null,
        paidAmount: plan.paid.toFixed(2),
        invoices: plan.allocations.map((allocation) => ({
          invoiceId: allocation.invoiceId,
          amount: allocation.amount.toFixed(2),
        })),
      },
    });
    return { id: paymentId, replayed: false };
  });
  return { payment: await getSupplierPayment(db, branchId, id), replayed };
}

/** Use case: void a payment, with a reason. The invoices it settled are open again by what it settled. */
export async function voidSupplierPayment(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  paymentId: string,
  input: VoidPayableDocumentRequest,
): Promise<SupplierPayment> {
  await withTransaction(db, async (tx) => {
    const payment = await findPayment(tx, branchId, paymentId, true);
    if (!payment) throw new NotFoundError('No such supplier payment', { id: paymentId });
    assertCanVoid('SUPPLIER_PAYMENT_STATUS', payment.status);
    await markVoided(tx, 'supplier_payment', paymentId, { reason: input.reason, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_payment.voided',
      entityId: paymentId,
      data: { number: payment.number, supplierId: payment.supplier.id, amount: payment.amount, reason: input.reason },
    });
  });
  return getSupplierPayment(db, branchId, paymentId);
}

// Credit notes

async function creditNoteOrFail(db: Queryable, branchId: string, id: string, lock = false) {
  const note = await findCreditNote(db, branchId, id, lock);
  if (!note) throw new NotFoundError('No such supplier credit note', { id });
  return note;
}

/** Use case: the branch's credit notes, the latest first. */
export async function listSupplierCreditNotes(
  db: Queryable,
  branchId: string,
  query: SupplierCreditNoteQuery,
): Promise<SupplierCreditNoteListResponse> {
  return findCreditNotes(db, branchId, query);
}

/**
 * Use case: a credit note from the supplier lowers one invoice, by no more than is open on it. Sent again with the
 * same idempotency key, it returns the note it made (`replayed`); another request with that key is refused (#186).
 */
export async function createSupplierCreditNote(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: CreateSupplierCreditNoteRequest,
  now = new Date(),
): Promise<{ note: SupplierCreditNote; replayed: boolean }> {
  const hash = requestHash(input);
  const { id, replayed } = await withTransaction(db, async (tx) => {
    const earlier = await replayedDocument(tx, 'supplier_credit_note', input.idempotencyKey, hash, branchId);
    if (earlier) return { id: earlier, replayed: true };
    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch, now);
    const noteDate = documentDate(input.noteDate, today, await findClosedThrough(tx, branch.id), 'noteDate');
    const invoice = (await invoicesToSettle(tx, branchId, [input.invoiceId])).get(input.invoiceId);
    if (!invoice) throw fieldError('No such supplier invoice at this branch', ['invoiceId']);
    const open = openBalance(invoice);
    if (open.lessThan(Money.of(input.amount))) {
      throw new AppError('INVOICE_BALANCE_EXCEEDED', 'The credit note is more than is open on the invoice', {
        invoiceId: input.invoiceId,
        open: open.toFixed(2),
      });
    }
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'SCN', businessDate: today });
    const noteId = await insertCreditNote(tx, {
      number,
      branchId,
      supplierId: invoice.supplierId,
      invoiceId: input.invoiceId,
      supplierReference: input.supplierReference,
      noteDate,
      amount: Money.of(input.amount).toFixed(2),
      taxAmount: Money.of(input.taxAmount).toFixed(2),
      reason: input.reason,
      userId: actor.userId,
      request: { idempotencyKey: input.idempotencyKey, requestHash: hash },
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_credit_note.posted',
      entityId: noteId,
      data: {
        number,
        supplierId: invoice.supplierId,
        invoiceId: input.invoiceId,
        amount: Money.of(input.amount).toFixed(2),
        taxAmount: Money.of(input.taxAmount).toFixed(2),
        reason: input.reason,
      },
    });
    return { id: noteId, replayed: false };
  });
  return { note: await creditNoteOrFail(db, branchId, id), replayed };
}

/** Use case: void a credit note, with a reason: the invoice is open again by its amount. */
export async function voidSupplierCreditNote(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  noteId: string,
  input: VoidPayableDocumentRequest,
): Promise<SupplierCreditNote> {
  await withTransaction(db, async (tx) => {
    const note = await creditNoteOrFail(tx, branchId, noteId, true);
    assertCanVoid('SUPPLIER_CREDIT_NOTE_STATUS', note.status);
    await markVoided(tx, 'supplier_credit_note', noteId, { reason: input.reason, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier_credit_note.voided',
      entityId: noteId,
      data: { number: note.number, invoiceId: note.invoice.id, amount: note.amount, reason: input.reason },
    });
  });
  return creditNoteOrFail(db, branchId, noteId);
}
