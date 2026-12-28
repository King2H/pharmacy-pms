import {
  businessDate,
  Money,
  UNREFERENCED_PAYMENT_METHOD_KINDS,
  type AllocateCustomerPaymentRequest,
  type CustomerPayment,
  type CustomerPaymentListResponse,
  type CustomerPaymentQuery,
  type CustomerPaymentReceipt,
  type OpenSalesResponse,
  type PaymentMethod,
  type ReceivablesQuery,
  type ReceivablesReport,
  type RecordCustomerPaymentRequest,
  type VoidCustomerPaymentRequest,
} from '@pms/shared';
import { findKeyedDocument, replayedDocument, requestHash } from '../../db/idempotency.js';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { ApprovalClient } from '../approvals/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findCustomer } from '../customers/index.js';
import { approveReferenceReuse, claimReferences, findPaymentMethod, methodScope } from '../finance/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findClosedThrough, findLetterhead, postingDate, type BranchRow } from '../organization/index.js';
import { readSetting } from '../settings/index.js';
import { counterShiftFor, recordShiftCash, returnToDrawer } from '../shifts/index.js';
import { findCustomerBalance, lockCustomerCredit } from './credit.repository.js';
import {
  findAccountCustomers,
  findAllocations,
  findOnAccount,
  findOpenSales,
  findPayment,
  findPayments,
  insertAllocations,
  insertPayment,
  markPaymentVoided,
  type OpenSaleRow,
  type PaymentRow,
} from './payments.repository.js';
import {
  ageSales,
  allocateOldestFirst,
  allocationRefusal,
  counterRefusal,
  dueDate,
  emptyBuckets,
  maySeePayment,
  voidRefusal,
  type Allocation,
  type Buckets,
  type PaymentRecorder,
} from './receivables.policy.js';

export type { PaymentRecorder } from './receivables.policy.js';

/**
 * Customer payments and receivables (#128, FR-FIN-4, ADR-0016). A payment takes off what a customer owes, as an
 * entry of its own in `customer_credit_entry`, and is allocated to its open credit sales. The customer's credit is
 * locked while it is posted, as a credit sale locks it (#93), so what is owed is read once.
 */

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

const notFound = (id: string) => new NotFoundError('No such customer payment', { id });

async function readPayment(db: Queryable, branchId: string, id: string): Promise<CustomerPayment> {
  const row = await findPayment(db, branchId, id);
  if (!row) throw notFound(id);
  const payment: Omit<PaymentRow, 'shiftId'> & { shiftId?: string | null } = { ...row };
  delete payment.shiftId;
  const [allocations, balance] = await Promise.all([
    findAllocations(db, id),
    findCustomerBalance(db, payment.customer.id),
  ]);
  const posted = payment.status === 'posted';
  return {
    ...payment,
    allocations: allocations.map((line) => ({ ...line, counts: posted && line.counts })),
    customerBalance: Money.of(balance).toFixed(),
  };
}

/** Use case: one payment, to finance and report readers, or to the seller who took it. */
export async function getCustomerPayment(
  db: Queryable,
  reader: PaymentRecorder,
  branchId: string,
  id: string,
): Promise<CustomerPayment> {
  const payment = await readPayment(db, branchId, id);
  if (!maySeePayment(reader, payment)) throw notFound(id);
  return payment;
}

/** Use case: the branch's payments in a period, newest first, with the posted total. */
export async function listCustomerPayments(
  db: Queryable,
  branchId: string,
  query: CustomerPaymentQuery,
): Promise<CustomerPaymentListResponse> {
  const found = await findPayments(db, branchId, query);
  return { ...found, totalAmount: Money.of(found.totalAmount).toFixed() };
}

/** The method a payment is made by: active and not credit; a reference where it needs one, none for cash. */
async function methodOf(db: Queryable, input: RecordCustomerPaymentRequest): Promise<PaymentMethod> {
  const method = await findPaymentMethod(db, input.methodId);
  if (!method || !method.isActive || method.kind === 'credit') {
    throw fieldError('Choose an active payment method other than credit', ['methodId']);
  }
  if (UNREFERENCED_PAYMENT_METHOD_KINDS.includes(method.kind) && input.reference !== null) {
    throw fieldError('Cash takes no reference', ['reference']);
  }
  if (method.requiresReference && input.reference === null) {
    throw fieldError(`Enter the ${method.nameEn} reference`, ['reference']);
  }
  if (input.intoDrawer && method.kind !== 'cash') throw fieldError('Only cash goes into the drawer', ['intoDrawer']);
  return method;
}

/** The day a payment is dated: today when left out; never later, never in a closed day; at the counter today. */
async function dateOf(
  db: Queryable,
  branchId: string,
  input: RecordCustomerPaymentRequest,
  today: string,
  atCounter: boolean,
): Promise<string> {
  if (input.paymentDate === null) return today;
  if (input.paymentDate > today) throw fieldError('The date cannot be in the future', ['paymentDate']);
  if (atCounter && input.paymentDate !== today) {
    throw fieldError('A payment into the drawer is taken today', ['paymentDate']);
  }
  const closedThrough = await findClosedThrough(db, branchId);
  if (closedThrough !== null && input.paymentDate <= closedThrough) {
    throw fieldError(`The business day ${input.paymentDate} is closed: date it after ${closedThrough}`, [
      'paymentDate',
    ]);
  }
  return input.paymentDate;
}

/**
 * The allocations of `available` to the customer's open sales: as chosen, or the oldest first. Chosen ones each name
 * an open sale, take no more than it owes, and together no more than `available`.
 */
function allocationsOf(
  chosen: RecordCustomerPaymentRequest['allocations'],
  open: readonly OpenSaleRow[],
  available: Money,
): Allocation[] {
  if (chosen === null) return allocateOldestFirst(available, open);
  const refusal = allocationRefusal(chosen, open, available);
  if (refusal?.kind === 'not_open') {
    throw fieldError('Not a sale this customer still owes on', ['allocations', refusal.index, 'saleId']);
  }
  if (refusal?.kind === 'over_owed') {
    throw new AppError('PAYMENT_EXCEEDS_BALANCE', `Only ${refusal.owed} is owed on sale ${refusal.number}`, {
      sale: refusal.number,
      owed: refusal.owed,
      field: ['body', 'allocations', refusal.index, 'amount'],
    });
  }
  if (refusal) throw fieldError(`At most ${refusal.available} is left to allocate`, ['allocations']);
  return chosen.map((line) => ({ saleId: line.saleId, amount: Money.of(line.amount) }));
}

const shown = (lines: readonly Allocation[]) =>
  lines.map((line) => ({ saleId: line.saleId, amount: line.amount.toFixed() }));

/**
 * Use case: a credit customer pays back. The payment never exceeds what the customer owes, and is allocated to their
 * open sales (the oldest first unless chosen); what is not allocated stays on account. Its reference is taken once in
 * its method's register (#122). A seller (pos.sell) takes it at the counter, today, in their open shift; finance may
 * take cash into their own drawer too. Cash taken in a shift goes into its drawer. Sent again with the same
 * idempotency key, it returns the payment it made (`replayed`); another request with that key is refused (#186).
 */
export async function recordCustomerPayment(
  db: Queryable,
  context: { limiter: AttemptLimiter; client: ApprovalClient },
  recorder: PaymentRecorder & { actor: AuditActor },
  branchId: string,
  input: RecordCustomerPaymentRequest,
  now = new Date(),
): Promise<{ payment: CustomerPayment; replayed: boolean }> {
  const { actor } = recorder;
  const hash = requestHash(input);
  const method = await methodOf(db, input);
  const references =
    input.reference === null
      ? []
      : [{ scope: methodScope(method.id), reference: input.reference, path: ['reference'] }];
  // A payment this key already made took its reference: it is returned below, not refused.
  const referenceApproval = (await findKeyedDocument(db, 'customer_payment', input.idempotencyKey))
    ? null
    : await approveReferenceReuse(
        db,
        { ...context, requesterId: recorder.userId, branchId },
        references,
        input.referenceApproval,
      );
  const { id, replayed } = await withTransaction(db, async (tx) => {
    const earlier = await replayedDocument(tx, 'customer_payment', input.idempotencyKey, hash, branchId);
    if (earlier) return { id: earlier, replayed: true };
    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch, now);
    if (counterRefusal(recorder, input, today)) {
      throw new AppError('FORBIDDEN', 'Only finance records a payment on another day', {
        permission: 'finance.manage',
      });
    }
    const atCounter = !recorder.managesFinance || input.intoDrawer;
    const paymentDate = await dateOf(tx, branchId, input, today, atCounter);
    const customer = await findCustomer(tx, input.customerId);
    if (!customer) throw fieldError('No such customer', ['customerId']);

    await lockCustomerCredit(tx, customer.id);
    const amount = Money.of(input.amount);
    const balance = Money.of(await findCustomerBalance(tx, customer.id));
    if (amount.greaterThan(balance)) {
      throw new AppError('PAYMENT_EXCEEDS_BALANCE', `${customer.name} owes ${balance.toFixed()}`, {
        balance: balance.toFixed(),
        field: ['body', 'amount'],
      });
    }
    const allocations = allocationsOf(input.allocations, await findOpenSales(tx, customer.id), amount);

    const shift = atCounter ? await counterShiftFor(tx, { branchId, userId: recorder.userId }) : null;
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'CPY', businessDate: today });
    const paymentId = await insertPayment(tx, {
      number,
      branchId,
      customerId: customer.id,
      paymentDate,
      methodId: method.id,
      reference: input.reference,
      payer: input.payer,
      notes: input.notes,
      amount: amount.toFixed(2),
      shiftId: shift?.id ?? null,
      userId: recorder.userId,
      idempotencyKey: input.idempotencyKey,
      requestHash: hash,
    });
    await insertAllocations(tx, paymentId, shown(allocations), recorder.userId);
    if (shift && method.kind === 'cash') {
      await recordShiftCash(tx, {
        shiftId: shift.id,
        kind: 'customer_payment',
        amount,
        docType: 'CPY',
        docId: paymentId,
        userId: recorder.userId,
      });
    }
    await claimReferences(
      tx,
      references,
      { type: 'customer_payment', id: paymentId, number },
      { approval: referenceApproval, requesterId: recorder.userId, branchId, ip: actor.ip },
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'customer_payment.received',
      entityId: paymentId,
      data: {
        number,
        customer: customer.code,
        paymentDate,
        method: method.code,
        reference: input.reference,
        amount: amount.toFixed(2),
        allocations: shown(allocations),
        shiftId: shift?.id ?? null,
      },
    });
    return { id: paymentId, replayed: false };
  });
  return { payment: await readPayment(db, branchId, id), replayed };
}

/** Use case: allocate what a posted payment keeps on account to the customer's open sales (the oldest first). */
export async function allocateCustomerPayment(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  id: string,
  input: AllocateCustomerPaymentRequest,
): Promise<CustomerPayment> {
  await withTransaction(db, async (tx) => {
    const payment = await findPayment(tx, branchId, id, true);
    if (!payment) throw notFound(id);
    if (payment.status !== 'posted') {
      throw new AppError('CUSTOMER_PAYMENT_STATUS', `Payment ${payment.number} is voided`, { status: payment.status });
    }
    await lockCustomerCredit(tx, payment.customer.id);
    const available = Money.of((await findPayment(tx, branchId, id))?.unallocated ?? '0');
    const allocations = allocationsOf(input.allocations, await findOpenSales(tx, payment.customer.id), available);
    if (allocations.length === 0) throw fieldError('Nothing to allocate', ['allocations']);
    await insertAllocations(tx, id, shown(allocations), actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'customer_payment.allocated',
      entityId: id,
      data: { number: payment.number, allocations: shown(allocations) },
    });
  });
  return readPayment(db, branchId, id);
}

/**
 * Use case: void a payment, with a reason; it is never changed. Not in a closed business day. What it took off comes
 * back on the customer's account, and its allocations stop counting. Drawer cash comes out of its shift while that
 * shift is open; a closed shift was counted with it. Its reference stays taken.
 */
export async function voidCustomerPayment(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  id: string,
  input: VoidCustomerPaymentRequest,
  now = new Date(),
): Promise<CustomerPayment> {
  await withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    const payment = await findPayment(tx, branchId, id, true);
    if (!payment) throw notFound(id);
    const refusal = voidRefusal(payment, await findClosedThrough(tx, branchId));
    if (refusal === 'voided') {
      throw new AppError('CUSTOMER_PAYMENT_STATUS', `Payment ${payment.number} is voided already`, {
        status: payment.status,
      });
    }
    if (refusal === 'day_closed') {
      throw new AppError('DAY_CLOSED', `The business day ${payment.paymentDate} is closed`, {
        date: payment.paymentDate,
      });
    }
    await lockCustomerCredit(tx, payment.customer.id);
    const voidDate = await postingDate(tx, branch, now);
    await markPaymentVoided(tx, id, { reason: input.reason, voidDate, userId: actor.userId });
    const cashTakenOut =
      payment.shiftId !== null && payment.method.kind === 'cash'
        ? await returnToDrawer(tx, {
            branchId,
            shiftId: payment.shiftId,
            userId: actor.userId,
            kind: 'customer_payment_void',
            amount: Money.of(payment.amount),
            docType: 'CPV',
            docId: id,
          })
        : false;
    await recordAuditEvent(tx, {
      actor,
      action: 'customer_payment.voided',
      entityId: id,
      data: { number: payment.number, amount: payment.amount, reason: input.reason, voidDate, cashTakenOut },
    });
  });
  return readPayment(db, branchId, id);
}

/** Use case: a payment's printed receipt, in the pharmacy's letterhead and the branch's printer width. */
export async function getCustomerPaymentReceipt(
  db: Queryable,
  reader: PaymentRecorder,
  branchId: string,
  id: string,
): Promise<CustomerPaymentReceipt> {
  const payment = await getCustomerPayment(db, reader, branchId, id);
  const [letterhead, width, language] = await Promise.all([
    findLetterhead(db, branchId),
    readSetting(db, 'pos.receipt_width', branchId),
    readSetting(db, 'ui.default_language', branchId),
  ]);
  if (!letterhead) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return {
    payment,
    pharmacy: letterhead.buyer,
    branch: {
      nameEn: letterhead.branch.nameEn,
      nameAm: letterhead.branch.nameAm,
      address: letterhead.branch.address,
      phone: letterhead.branch.phone,
    },
    width: width as CustomerPaymentReceipt['width'],
    language: language as CustomerPaymentReceipt['language'],
  };
}

/** Use case: the credit sales a customer still owes on, oldest first, to allocate a payment to. */
export async function getOpenSales(db: Queryable, customerId: string): Promise<OpenSalesResponse> {
  const customer = await findCustomer(db, customerId);
  if (!customer) throw new NotFoundError('No such customer', { id: customerId });
  const [sales, onAccount, balance] = await Promise.all([
    findOpenSales(db, customer.id),
    findOnAccount(db, customer.id),
    findCustomerBalance(db, customer.id),
  ]);
  return {
    customer: {
      id: customer.id,
      code: customer.code,
      name: customer.name,
      paymentTermsDays: customer.paymentTermsDays,
    },
    balance: Money.of(balance).toFixed(),
    onAccount: Money.of(onAccount.get(customer.id) ?? '0').toFixed(),
    sales: sales.map((sale) => ({
      saleId: sale.saleId,
      number: sale.number,
      businessDate: sale.businessDate,
      dueDate: dueDate(sale.businessDate, customer.paymentTermsDays),
      credit: Money.of(sale.credit).toFixed(),
      paid: Money.of(sale.paid).toFixed(),
      owed: Money.of(sale.owed).toFixed(),
    })),
  };
}

const fixed = (buckets: Buckets) =>
  Object.fromEntries(Object.entries(buckets).map(([key, value]) => [key, value.toFixed()])) as {
    [K in keyof Buckets]: string;
  };

/**
 * Use case: the receivables report (FR-FIN-4): what each customer owes today, by days past each sale's due date
 * (its business day plus the customer's payment terms), less what it keeps on account. Every branch's sales count:
 * a customer's account is the pharmacy's.
 */
export async function getReceivables(
  db: Queryable,
  branchId: string,
  query: ReceivablesQuery,
  now = new Date(),
): Promise<ReceivablesReport> {
  const branch = await branchOf(db, branchId);
  const asOf = query.asOf ?? businessDate(now, branch.timeZone);
  const [open, onAccount] = await Promise.all([findOpenSales(db, null), findOnAccount(db, null)]);
  const ids = [...new Set([...open.map((sale) => sale.customerId), ...onAccount.keys()])];
  const customers = await findAccountCustomers(db, ids, query.search);
  const totals = { buckets: emptyBuckets(), onAccount: Money.zero, balance: Money.zero };
  const rows = customers.flatMap((customer) => {
    const sales = open.filter((sale) => sale.customerId === customer.id);
    const kept = Money.of(onAccount.get(customer.id) ?? '0');
    if (sales.length === 0 && !kept.isPositive()) return [];
    const buckets = ageSales(sales, customer.paymentTermsDays, asOf);
    const balance = Money.sum(Object.values(buckets)).minus(kept);
    for (const key of Object.keys(buckets) as (keyof Buckets)[]) {
      totals.buckets[key] = totals.buckets[key].plus(buckets[key]);
    }
    totals.onAccount = totals.onAccount.plus(kept);
    totals.balance = totals.balance.plus(balance);
    const firstSale = sales[0];
    return [
      {
        customer,
        buckets: fixed(buckets),
        onAccount: kept.toFixed(),
        balance: balance.toFixed(),
        oldestDueDate: firstSale ? dueDate(firstSale.businessDate, customer.paymentTermsDays) : null,
      },
    ];
  });
  return {
    asOf,
    customers: rows,
    totals: {
      buckets: fixed(totals.buckets),
      onAccount: totals.onAccount.toFixed(),
      balance: totals.balance.toFixed(),
    },
  };
}
