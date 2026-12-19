import {
  addDays,
  ageingBucket,
  AGEING_BUCKETS,
  type AgeingBucket,
  daysBetween,
  Money,
  type PayableDocumentStatus,
  type SupplierInvoiceStatus,
  withholdingOn,
  type WithholdingRule,
} from '@pms/shared';
import { AppError } from '../../lib/errors.js';

/** An invoice falls due after the supplier's payment terms (0: on the invoice date). */
export function dueDate(invoiceDate: string, paymentTermsDays: number): string {
  return addDays(invoiceDate, paymentTermsDays);
}

export interface InvoiceBalance {
  amount: string;
  paid: string;
  credited: string;
}

export function openBalance(invoice: InvoiceBalance): Money {
  return Money.of(invoice.amount).minus(Money.of(invoice.paid)).minus(Money.of(invoice.credited));
}

/** What a return to the supplier is worth on one invoice it was bought on, and what can be credited there. */
export interface ReturnCredit {
  /** The goods' cost plus the invoice's VAT share: what the supplier owes for them. */
  due: Money;
  /** The credit note: no more than is still open on the invoice (nothing once it is paid). */
  amount: Money;
  /** The VAT part of the credit note, in proportion. */
  taxAmount: Money;
}

/**
 * The credit a return earns on an invoice (#68): the goods' cost, plus VAT in the invoice's own proportion of VAT
 * to subtotal, rounded to the cent; credited up to what is open on the invoice, the VAT part in proportion.
 */
export function returnCredit(cost: Money, invoice: { subtotal: string; taxAmount: string }, open: Money): ReturnCredit {
  const goods = cost.round();
  const subtotal = Money.of(invoice.subtotal);
  const vat = subtotal.isPositive() ? goods.times(invoice.taxAmount).dividedBy(invoice.subtotal).round() : Money.zero;
  const due = goods.plus(vat);
  const amount = Money.max(Money.zero, Money.min(due, open));
  if (amount.isZero()) return { due, amount, taxAmount: Money.zero };
  if (amount.equals(due)) return { due, amount, taxAmount: vat };
  return { due, amount, taxAmount: vat.times(amount.toString()).dividedBy(due.toString()).round() };
}

export function invoiceStatus(invoice: InvoiceBalance): SupplierInvoiceStatus {
  const open = openBalance(invoice);
  if (!open.isPositive()) return 'paid';
  return open.equals(Money.of(invoice.amount)) ? 'open' : 'partially_paid';
}

/** Days past due on `today`; 0 when not yet due or nothing is left to pay. */
export function daysOverdue(invoice: InvoiceBalance & { dueDate: string }, today: string): number {
  if (!openBalance(invoice).isPositive()) return 0;
  return Math.max(0, daysBetween(invoice.dueDate, today));
}

export { ageingBucket };

export type BucketTotals = Record<AgeingBucket | 'total', Money>;

const emptyTotals = (): BucketTotals =>
  Object.fromEntries([...AGEING_BUCKETS, 'total'].map((key) => [key, Money.zero])) as BucketTotals;

export interface AgeingInvoice {
  supplierId: string;
  dueDate: string;
  open: Money;
}

/** What each supplier is owed, by age on `asOf`, and the totals. Only invoices with something open count. */
export function ageing(
  invoices: readonly AgeingInvoice[],
  asOf: string,
): { suppliers: Map<string, BucketTotals & { invoices: number }>; totals: BucketTotals } {
  const suppliers = new Map<string, BucketTotals & { invoices: number }>();
  const totals = emptyTotals();
  for (const invoice of invoices) {
    if (!invoice.open.isPositive()) continue;
    const bucket = ageingBucket(invoice.dueDate, asOf);
    const supplier = suppliers.get(invoice.supplierId) ?? { ...emptyTotals(), invoices: 0 };
    supplier[bucket] = supplier[bucket].plus(invoice.open);
    supplier.total = supplier.total.plus(invoice.open);
    supplier.invoices += 1;
    suppliers.set(invoice.supplierId, supplier);
    totals[bucket] = totals[bucket].plus(invoice.open);
    totals.total = totals.total.plus(invoice.open);
  }
  return { suppliers, totals };
}

/** Open amounts and their count. */
export interface Counted {
  count: number;
  amount: Money;
}

/**
 * What is overdue on `asOf` (the payables ageing's buckets past due) and what falls due from `asOf` to `through`,
 * at what is left open; settled invoices count in neither.
 */
export function dueSoon(
  invoices: readonly AgeingInvoice[],
  asOf: string,
  through: string,
): { overdue: Counted; dueThisWeek: Counted } {
  const overdue: Counted = { count: 0, amount: Money.zero };
  const dueThisWeek: Counted = { count: 0, amount: Money.zero };
  for (const invoice of invoices) {
    if (!invoice.open.isPositive()) continue;
    const into =
      ageingBucket(invoice.dueDate, asOf) !== 'current' ? overdue : invoice.dueDate <= through ? dueThisWeek : null;
    if (!into) continue;
    into.count += 1;
    into.amount = into.amount.plus(invoice.open);
  }
  return { overdue, dueThisWeek };
}

export interface AllocationToCheck {
  index: number;
  invoiceId: string;
  amount: string;
}

export interface InvoiceToSettle extends InvoiceBalance {
  id: string;
  supplierId: string;
  subtotal: string;
}

export type AllocationProblem =
  | { index: number; kind: 'unknown_invoice' }
  | { index: number; kind: 'other_supplier' }
  | { index: number; kind: 'exceeds_open'; open: string };

/** Each allocation must settle an invoice of the supplier, by no more than what is open on it. */
export function checkAllocations(
  supplierId: string,
  allocations: readonly AllocationToCheck[],
  invoices: ReadonlyMap<string, InvoiceToSettle>,
): AllocationProblem | null {
  for (const allocation of allocations) {
    const invoice = invoices.get(allocation.invoiceId);
    if (!invoice) return { index: allocation.index, kind: 'unknown_invoice' };
    if (invoice.supplierId !== supplierId) return { index: allocation.index, kind: 'other_supplier' };
    const open = openBalance(invoice);
    if (open.lessThan(Money.of(allocation.amount))) {
      return { index: allocation.index, kind: 'exceeds_open', open: open.toFixed(2) };
    }
  }
  return null;
}

export interface PlannedAllocation {
  invoiceId: string;
  amount: Money;
  withholding: Money;
}

/**
 * A payment's allocations with what each withholds (none unless `rule` is given), and its totals: what it settles,
 * what is withheld and what is paid to the supplier.
 */
export function planPayment(
  allocations: readonly { invoiceId: string; amount: string }[],
  invoices: ReadonlyMap<string, InvoiceToSettle>,
  rule: WithholdingRule | null,
): { allocations: PlannedAllocation[]; amount: Money; withholding: Money; paid: Money } {
  const planned = allocations.map((allocation) => {
    const invoice = invoices.get(allocation.invoiceId);
    if (!invoice) throw new Error(`Invoice ${allocation.invoiceId} was not read`);
    return {
      invoiceId: allocation.invoiceId,
      amount: Money.of(allocation.amount),
      withholding: rule ? withholdingOn(allocation.amount, invoice, rule) : Money.zero,
    };
  });
  const amount = Money.sum(planned.map((allocation) => allocation.amount));
  const withholding = Money.sum(planned.map((allocation) => allocation.withholding));
  return { allocations: planned, amount, withholding, paid: amount.minus(withholding) };
}

/** A payment or credit note can only be voided once. */
export function assertCanVoid(
  code: 'SUPPLIER_PAYMENT_STATUS' | 'SUPPLIER_CREDIT_NOTE_STATUS',
  status: PayableDocumentStatus,
): void {
  if (status !== 'posted') throw new AppError(code, `A ${status} document cannot be voided`, { status });
}
