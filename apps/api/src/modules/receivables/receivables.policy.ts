import { ageingBucket, AGEING_BUCKETS, addDays, Money, type AgeingBucket } from '@pms/shared';

/**
 * Customer accounts (#93, #128, ADR-0007 §3, ADR-0016): what a customer may take on credit, how a payment is
 * allocated to its open sales, who records and voids payments, and how what is owed ages. Pure functions.
 */

/**
 * What a credit customer may still take on credit (#93): their limit less what they owe, never below zero. A credit
 * sale is taken only if its credit fits in it. A customer with money on account may use it.
 */
export function creditLeft(limit: string, balance: string): Money {
  return Money.max(Money.of(limit).minus(Money.of(balance)), Money.zero);
}

/** A credit sale still owed, as a payment is allocated to it. */
export interface OpenSale {
  saleId: string;
  number: string;
  businessDate: string;
  owed: string;
}

export interface Allocation {
  saleId: string;
  amount: Money;
}

/** `amount` allocated to the open sales oldest first (they come oldest first), each up to what it owes. */
export function allocateOldestFirst(amount: Money, sales: readonly OpenSale[]): Allocation[] {
  const allocations: Allocation[] = [];
  let left = amount;
  for (const sale of sales) {
    if (!left.isPositive()) break;
    const share = Money.min(left, Money.of(sale.owed));
    if (!share.isPositive()) continue;
    allocations.push({ saleId: sale.saleId, amount: share });
    left = left.minus(share);
  }
  return allocations;
}

export type AllocationRefusal =
  | { kind: 'not_open'; index: number }
  | { kind: 'over_owed'; index: number; number: string; owed: string }
  | { kind: 'over_available'; available: string };

/**
 * Why allocations as chosen cannot stand, or null: each names an open sale of the customer and takes no more than it
 * owes, and together they take no more than the payment has left to allocate.
 */
export function allocationRefusal(
  lines: readonly { saleId: string; amount: string }[],
  sales: readonly OpenSale[],
  available: Money,
): AllocationRefusal | null {
  for (const [index, line] of lines.entries()) {
    const sale = sales.find((open) => open.saleId === line.saleId);
    if (!sale) return { kind: 'not_open', index };
    if (Money.of(line.amount).greaterThan(Money.of(sale.owed))) {
      return { kind: 'over_owed', index, number: sale.number, owed: Money.of(sale.owed).toFixed() };
    }
  }
  if (Money.sum(lines.map((line) => Money.of(line.amount))).greaterThan(available)) {
    return { kind: 'over_available', available: available.toFixed() };
  }
  return null;
}

/** Who records a payment: finance anywhere and any day; a seller (pos.sell) at the counter, in their open shift. */
export interface PaymentRecorder {
  userId: string;
  managesFinance: boolean;
  readsAll: boolean;
}

/**
 * Why a seller without finance.manage may not record this payment as asked, or null: at the counter a payment is
 * taken today, never dated back.
 */
export function counterRefusal(
  recorder: PaymentRecorder,
  input: { paymentDate: string | null },
  today: string,
): 'not_today' | null {
  if (recorder.managesFinance) return null;
  return input.paymentDate !== null && input.paymentDate !== today ? 'not_today' : null;
}

/** Whether a reader may see a payment: finance and report readers see the branch's; a seller the ones they took. */
export function maySeePayment(reader: PaymentRecorder, payment: { createdBy: { id: string } }): boolean {
  return reader.managesFinance || reader.readsAll || payment.createdBy.id === reader.userId;
}

/** Why a payment cannot be voided, or null. A void in a closed business day is refused. */
export function voidRefusal(
  payment: { status: string; paymentDate: string },
  closedThrough: string | null,
): 'voided' | 'day_closed' | null {
  if (payment.status !== 'posted') return 'voided';
  if (closedThrough !== null && payment.paymentDate <= closedThrough) return 'day_closed';
  return null;
}

/** A credit sale's due date: its business day plus the customer's payment terms. */
export function dueDate(businessDate: string, paymentTermsDays: number): string {
  return addDays(businessDate, paymentTermsDays);
}

export type Buckets = Record<AgeingBucket, Money>;

export const emptyBuckets = (): Buckets =>
  Object.fromEntries(AGEING_BUCKETS.map((bucket) => [bucket, Money.zero])) as Buckets;

/** What each open sale owes, in the bucket of its days past due on `asOf`. */
export function ageSales(
  sales: readonly { businessDate: string; owed: string }[],
  paymentTermsDays: number,
  asOf: string,
): Buckets {
  const buckets = emptyBuckets();
  for (const sale of sales) {
    const bucket = ageingBucket(dueDate(sale.businessDate, paymentTermsDays), asOf);
    buckets[bucket] = buckets[bucket].plus(Money.of(sale.owed));
  }
  return buckets;
}
