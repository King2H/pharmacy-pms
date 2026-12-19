import {
  addDays,
  businessDate,
  gregorianMonthLength,
  Money,
  type ExpiryCalendarQuery,
  type ExpiryCalendarResponse,
  type ExpiryLine,
  type ExpiryReportQuery,
  type ExpiryReportResponse,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { raiseAlert } from '../alerts/index.js';
import { recordAuditEvent, SYSTEM_ACTOR } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import {
  findActiveBranches,
  findBranch,
  findBranchLocations,
  type BranchRow,
  postingDate,
} from '../organization/index.js';
import { readSetting } from '../settings/index.js';
import { enteredWindow, monthsFrom, suggestedActions, thresholdFor, total } from './expiry.policy.js';
import {
  findExpiredOutsideQuarantine,
  findExpiryStock,
  insertExpiryRun,
  lockExpiryRun,
  type ExpiryStockRow,
} from './expiry.repository.js';
import { newIds } from './ledger.repository.js';
import { postMovements } from './ledger.service.js';

async function branchOrFail(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

interface ReportInput {
  branchId: string;
  /** Show what stock is worth at cost (costs.view). */
  withCost: boolean;
  now?: Date;
}

/**
 * Use case: the near-expiry list (FR-BAT-4): stock outside Quarantine expiring within the longest threshold, each
 * with the threshold it is within and what to do about it, and the expired stock still held. With a month, the
 * stock expiring in that month instead (the expiry calendar's detail); with a period (#140), the stock expiring in it.
 */
export async function expiryReport(
  db: Queryable,
  input: ReportInput & { query: ExpiryReportQuery },
): Promise<ExpiryReportResponse> {
  const branch = await branchOrFail(db, input.branchId);
  const today = businessDate(input.now ?? new Date(), branch.timeZone);
  const [thresholds, branches] = await Promise.all([
    readSetting(db, 'expiry.near_expiry_days', branch.id),
    findActiveBranches(db),
  ]);
  const month = input.query.month ?? null;
  const period = input.query.from && input.query.to ? { from: input.query.from, to: input.query.to } : null;
  let range: { from: string; to: string };
  if (period) {
    // What expired before today is the expired list's, not the period's: the period starts today at the earliest.
    range = { from: period.from > today ? period.from : today, to: period.to };
  } else if (month) {
    const [year, monthNo] = month.split('-').map(Number) as [number, number];
    const first = `${month}-01`;
    range = { from: first > today ? first : today, to: `${month}-${gregorianMonthLength(year, monthNo)}` };
  } else {
    range = { from: today, to: addDays(today, Math.max(...thresholds)) };
  }
  const [near, expired] = await Promise.all([
    range.from <= range.to
      ? findExpiryStock(db, branch.id, { today, ...range, outsideQuarantine: true })
      : Promise.resolve([]),
    month || period
      ? Promise.resolve([])
      : findExpiryStock(db, branch.id, { today, from: null, to: addDays(today, -1), outsideQuarantine: false }),
  ]);
  const line = (row: ExpiryStockRow): ExpiryLine => ({
    ...row,
    value: input.withCost ? Money.of(row.value).toFixed(2) : null,
    threshold: thresholdFor(row.daysLeft, thresholds),
    actions: suggestedActions(row.daysLeft, thresholds, {
      batchStatus: row.batchStatus,
      branches: branches.length,
    }),
  });
  return {
    today,
    month,
    period,
    thresholds,
    near: near.map(line),
    expired: expired.map(line),
    totals: {
      thresholds: thresholds.map((days) => ({
        days,
        ...total(
          near.filter((row) => thresholdFor(row.daysLeft, thresholds) === days),
          input.withCost,
        ),
      })),
      expired: total(expired, input.withCost),
    },
  };
}

/** Use case: the expiry calendar (FR-BAT-4): stock outside Quarantine by the month it expires, from this month. */
export async function expiryCalendar(
  db: Queryable,
  input: ReportInput & { query: ExpiryCalendarQuery },
): Promise<ExpiryCalendarResponse> {
  const branch = await branchOrFail(db, input.branchId);
  const today = businessDate(input.now ?? new Date(), branch.timeZone);
  const rows = await findExpiryStock(db, branch.id, { today, from: today, to: null, outsideQuarantine: true });
  const months = monthsFrom(today, input.query.months);
  const last = months[months.length - 1] as string;
  return {
    today,
    months: months.map((month) => ({
      month,
      ...total(
        rows.filter((row) => row.expiryDate.startsWith(month)),
        input.withCost,
      ),
    })),
    later: total(
      rows.filter((row) => row.expiryDate.slice(0, 7) > last),
      input.withCost,
    ),
  };
}

export interface ExpiryRunResult {
  branchId: string;
  businessDate: string;
  /** EXQ number, when expired stock was moved. */
  number: string | null;
  lots: number;
  baseUnits: number;
}

/**
 * The daily expiry run at one branch (G7), once per business date: expired stock anywhere but Quarantine moves to
 * the default Quarantine (EXQ movements at the lots' cost) with an alert, and the lots that came within the
 * shortest near-expiry threshold since the last run raise another. It only moves stock: expired stock is unsellable
 * by rule whether or not this has run. Null when it already ran today.
 */
export async function runExpiry(db: Queryable, branch: BranchRow, now: Date): Promise<ExpiryRunResult | null> {
  return withTransaction(db, async (tx) => {
    // After a day close, the run belongs to the next open day, like any other document.
    const today = await postingDate(tx, branch, now);
    const { ranToday, lastRun } = await lockExpiryRun(tx, branch.id, today);
    if (ranToday) return null;
    const actor = { ...SYSTEM_ACTOR, branchId: branch.id };
    const stock = await findExpiredOutsideQuarantine(tx, branch.id, today);
    const [id] = (await newIds(tx, 1)) as [string];
    const baseUnits = stock.reduce((sum, line) => sum + line.quantity, 0);
    const value = Money.sum(stock.map((line) => Money.of(line.unitCost).times(line.quantity)));
    let number: string | null = null;
    let quarantineId: string | null = null;
    if (stock.length > 0) {
      const quarantine = (await findBranchLocations(tx, branch.id)).find(
        (location) => location.kind === 'quarantine' && location.isDefault,
      );
      if (!quarantine) throw new Error(`Branch ${branch.id} has no default Quarantine location`);
      quarantineId = quarantine.id;
      ({ number } = await nextDocumentNumber(tx, { branch, docType: 'EXQ', businessDate: today }));
    }
    await insertExpiryRun(tx, {
      id,
      branchId: branch.id,
      businessDate: today,
      number,
      lots: stock.length,
      baseUnits,
      value: value.toString(),
    });
    if (number !== null && quarantineId !== null) {
      // One line id per move pairs its way out with its way in.
      const lineIds = await newIds(tx, stock.length);
      const movement = (line: (typeof stock)[number], index: number) => ({
        branchId: branch.id,
        lotId: line.lotId,
        unitCost: line.unitCost,
        docType: 'EXQ',
        docId: id,
        docLineId: lineIds[index] as string,
        businessDate: today,
      });
      await postMovements(
        tx,
        stock.flatMap((line, index) => [
          {
            ...movement(line, index),
            locationId: line.locationId,
            qtyDelta: -line.quantity,
            movementType: 'transfer_out' as const,
          },
          {
            ...movement(line, index),
            locationId: quarantineId,
            qtyDelta: line.quantity,
            movementType: 'transfer_in' as const,
          },
        ]),
        null,
      );
      await recordAuditEvent(tx, {
        actor,
        action: 'expiry.quarantined',
        entityId: id,
        data: { number, businessDate: today, lots: stock.length, baseUnits, value: value.toFixed(2) },
      });
      await raiseAlert(tx, {
        branchId: branch.id,
        severity: 'warning',
        businessDate: today,
        data: { kind: 'expired_quarantined', quarantineId: id, number, lots: stock.length, quantity: baseUnits },
      });
    }

    const thresholds = await readSetting(tx, 'expiry.near_expiry_days', branch.id);
    const days = Math.min(...thresholds);
    const window = { from: lastRun ? addDays(lastRun, days) : null, to: addDays(today, days) };
    const entered = (
      await findExpiryStock(tx, branch.id, { today, from: today, to: window.to, outsideQuarantine: true })
    ).filter((row) => row.batchStatus === 'ok' && enteredWindow(row.expiryDate, window));
    if (entered.length > 0) {
      await raiseAlert(tx, {
        branchId: branch.id,
        severity: 'info',
        businessDate: today,
        data: {
          kind: 'near_expiry',
          days,
          lots: entered.length,
          quantity: entered.reduce((sum, row) => sum + row.quantity, 0),
        },
      });
    }
    return { branchId: branch.id, businessDate: today, number, lots: stock.length, baseUnits };
  });
}

/**
 * The daily expiry job: every open branch, each in its own transaction, so one branch's failure does not hold the
 * others back. Runs at start-up and through the day; a branch that already ran today is skipped.
 */
export async function quarantineExpiredStock(db: Queryable, now = new Date()): Promise<ExpiryRunResult[]> {
  const results: ExpiryRunResult[] = [];
  const errors: unknown[] = [];
  for (const branch of await findActiveBranches(db)) {
    try {
      const result = await runExpiry(db, branch, now);
      if (result) results.push(result);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, `The expiry run failed at ${errors.length} branch(es)`);
  return results;
}
