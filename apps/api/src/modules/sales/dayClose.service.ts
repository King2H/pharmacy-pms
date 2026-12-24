import { businessDate, Money, type CloseDayRequest, type DayReport, type DayReportQuery } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditEvent } from '../audit/index.js';
import { findBranch, findClosedThrough, holdBusinessDay, type BranchRow } from '../organization/index.js';
import { findDayPaymentReferences, findDayPayments, findDayReceived } from '../receivables/index.js';
import {
  findDayClose,
  findDayDocuments,
  findDayMethods,
  findDayReferences,
  findDayShifts,
  findOpenShiftsThrough,
  insertDayClose,
} from './dayClose.repository.js';
import type { SaleActor } from './sales.service.js';

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

type Method = DayReport['methods'][number]['method'];

/**
 * By payment method, in counter order: what the day's sales took and its voids and returns gave back, and what
 * customers paid on account (#128), less payments voided that day.
 */
function dayMethods(
  sales: readonly { method: Method; sortOrder: number; taken: string; refunded: string }[],
  received: readonly { method: Method; sortOrder: number; received: string }[],
): DayReport['methods'] {
  const byId = new Map<string, { method: Method; sortOrder: number; taken: Money; refunded: Money; received: Money }>();
  const entry = (method: Method, sortOrder: number) => {
    const found = byId.get(method.id);
    if (found) return found;
    const fresh = { method, sortOrder, taken: Money.zero, refunded: Money.zero, received: Money.zero };
    byId.set(method.id, fresh);
    return fresh;
  };
  for (const row of sales) {
    const line = entry(row.method, row.sortOrder);
    line.taken = Money.of(row.taken);
    line.refunded = Money.of(row.refunded);
  }
  for (const row of received) entry(row.method, row.sortOrder).received = Money.of(row.received);
  return [...byId.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.method.code.localeCompare(b.method.code))
    .map((line) => ({
      method: line.method,
      taken: line.taken.toFixed(),
      refunded: line.refunded.toFixed(),
      received: line.received.toFixed(),
      net: line.taken.minus(line.refunded).plus(line.received).toFixed(),
    }));
}

/** The day's report, read from its documents (ADR-0016): the same before and after the close. */
async function dayReport(db: Queryable, branchId: string, date: string): Promise<DayReport> {
  const closedThrough = await findClosedThrough(db, branchId);
  const close = (await findDayClose(db, branchId, date)) ?? null;
  const documents = await findDayDocuments(db, branchId, date);
  const methods = dayMethods(await findDayMethods(db, branchId, date), await findDayReceived(db, branchId, date));
  const references = [
    ...(await findDayReferences(db, branchId, date)),
    ...(await findDayPaymentReferences(db, branchId, date)),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number.localeCompare(b.number));
  const customerPayments = await findDayPayments(db, branchId, date);
  const shifts = await findDayShifts(db, branchId, date);
  const closedShifts = shifts.filter((shift) => shift.status === 'closed');
  const total = (pick: (shift: (typeof shifts)[number]) => string | null) =>
    Money.sum(closedShifts.map((shift) => Money.of(pick(shift) ?? '0'))).toFixed();
  return {
    businessDate: date,
    // A day before the latest close is locked with it, closed or not (a day with nothing to close).
    status: closedThrough !== null && date <= closedThrough ? 'closed' : 'open',
    closedThrough,
    close,
    ...documents,
    methods,
    references,
    customerPayments,
    shifts,
    cash: {
      expected: total((shift) => shift.expectedCash),
      counted: total((shift) => shift.countedCash),
      variance: total((shift) => shift.variance),
    },
  };
}

/** Use case: the report of a branch's business day, today by default (#94). */
export async function getDayReport(
  db: Queryable,
  branchId: string,
  query: DayReportQuery,
  now = new Date(),
): Promise<DayReport> {
  const branch = await branchOf(db, branchId);
  return dayReport(db, branchId, query.date ?? businessDate(now, branch.timeZone));
}

/**
 * Use case: close a branch's business day (#94, FR-FIN-2). Today or an earlier day after the last closed one, once
 * every shift of it and the days before is closed. From then on nothing is dated on or before it: documents go to
 * the next open day. Closing waits for documents being posted at the branch, and they for it.
 */
export async function closeDay(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  input: CloseDayRequest,
  now = new Date(),
): Promise<DayReport> {
  return withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    await holdBusinessDay(tx, branchId, 'close');
    const date = input.businessDate;
    const refuse = (reason: 'future' | 'closed' | 'open_shifts', details: Record<string, unknown> = {}) =>
      new AppError('DAY_NOT_CLOSABLE', `The business day ${date} cannot be closed`, { reason, ...details });
    if (date > businessDate(now, branch.timeZone)) throw refuse('future');
    const closedThrough = await findClosedThrough(tx, branchId);
    if (closedThrough !== null && date <= closedThrough) throw refuse('closed', { closedThrough });
    const open = await findOpenShiftsThrough(tx, branchId, date);
    if (open.length > 0) throw refuse('open_shifts', { shifts: open.map((shift) => shift.number) });

    const id = await insertDayClose(tx, { branchId, businessDate: date, note: input.note, userId: actor.userId });
    const report = await dayReport(tx, branchId, date);
    await recordAuditEvent(tx, {
      actor,
      action: 'day.closed',
      entityId: id,
      data: {
        businessDate: date,
        note: input.note,
        sales: report.sales,
        voids: report.voids,
        returns: report.returns,
        lateEntries: report.lateEntries,
        methods: report.methods.map((row) => ({ method: row.method.code, net: row.net })),
        customerPayments: report.customerPayments.received,
        cash: report.cash,
      },
    });
    return report;
  });
}
