import {
  businessDate,
  earliestChange,
  Money,
  ruleOn,
  ruleStatus,
  taxPeriodRows,
  type ApprovalInput,
  type SalesTax,
  type ScheduleTaxRateRequest,
  type ScheduleTaxRegimeRequest,
  type TaxConfiguration,
  type TaxRegime,
  type TaxSummary,
  type TaxPeriod,
  type TaxSummaryQuery,
  type WithholdingRule,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordApproval, verifyApproval, type ApprovalClient } from '../approvals/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findBranch } from '../organization/index.js';
import { changeDateRefusal, earliestRegimeStart, regimeOn, summarize } from './tax.policy.js';
import {
  deleteRate,
  deleteRegime,
  findDailyInputVat,
  findDailySales,
  findOutputVatByRate,
  findRates,
  findRegimes,
  holdTaxRules,
  insertRate,
  insertRegime,
  type RateRow,
} from './tax.repository.js';

/** The permission a tax change needs, from the requester and, separately, from the approver (ADR-0013 rule 7). */
export const TAX_CHANGE_PERMISSION = 'settings.manage';

export interface TaxChanger {
  actor: AuditActor;
  userId: string;
  branchId: string;
  limiter: AttemptLimiter;
  client: ApprovalClient;
}

/** Today at the signed-in branch: changes start after it. */
async function today(db: Queryable, branchId: string): Promise<string> {
  const branch = await findBranch(db, branchId);
  return businessDate(new Date(), branch?.timeZone);
}

/** The rules a sale applies on its business date: VAT on standard-rated goods under the VAT regime. */
export async function salesTaxOn(db: Queryable, day: string): Promise<SalesTax> {
  const [regimes, rates] = await Promise.all([findRegimes(db), findRates(db, 'vat')]);
  return { vatRegistered: regimeOn(regimes, day) === 'vat', vatRatePercent: ruleOn(rates, day)?.ratePercent ?? '0' };
}

/** The regime in force on a day, for a document dated that day. */
export async function taxRegimeOn(db: Queryable, day: string): Promise<TaxRegime> {
  return regimeOn(await findRegimes(db), day);
}

/** The withholding rate and threshold in force on a payment's date (G25). */
export async function withholdingRuleOn(db: Queryable, day: string): Promise<WithholdingRule> {
  const rule = ruleOn(await findRates(db, 'withholding'), day);
  if (!rule) throw new Error('No withholding rate is in force');
  return { ratePercent: rule.ratePercent, threshold: rule.threshold as string };
}

/** Use case: the regime and rates in force today, and every change, the latest first. */
export async function getTaxConfiguration(db: Queryable, branchId: string): Promise<TaxConfiguration> {
  const [day, regimes, rates] = await Promise.all([today(db, branchId), findRegimes(db), findRates(db)]);
  const ofKind = (kind: RateRow['kind']) => rates.filter((rate) => rate.kind === kind);
  const rateOn = (kind: RateRow['kind']) => ruleOn(ofKind(kind), day);
  return {
    today: day,
    regime: regimeOn(regimes, day),
    rates: {
      vat: rateOn('vat')?.ratePercent ?? '0',
      turnoverTax: rateOn('turnover_tax')?.ratePercent ?? '0',
      withholding: {
        ratePercent: rateOn('withholding')?.ratePercent ?? '0',
        threshold: rateOn('withholding')?.threshold ?? '0',
      },
    },
    regimeChanges: regimes.map((regime) => ({ ...regime, status: ruleStatus(regime, regimes, day) })),
    rateChanges: rates.map((rate) => ({ ...rate, status: ruleStatus(rate, ofKind(rate.kind), day) })),
  };
}

function refuseDate(effectiveFrom: string, day: string, kind: 'regime' | 'rate'): void {
  const refusal = changeDateRefusal(effectiveFrom, day, kind);
  if (refusal === null) return;
  throw new AppError(
    'TAX_CHANGE_DATE',
    refusal === 'past'
      ? 'A tax change starts after today'
      : 'A tax regime starts on the first day of a Gregorian or Ethiopian month',
    {
      field: ['body', 'effectiveFrom'],
      reason: refusal,
      earliest: kind === 'regime' ? earliestRegimeStart(day) : earliestChange(day),
    },
  );
}

async function approve(db: Queryable, changer: TaxChanger, approval: ApprovalInput) {
  return verifyApproval(db, changer.limiter, changer.client, {
    requesterId: changer.userId,
    branchId: changer.branchId,
    permission: TAX_CHANGE_PERMISSION,
    input: approval,
  });
}

const changeExists = (effectiveFrom: string) =>
  new AppError('TAX_CHANGE_EXISTS', 'A change of this tax rule already starts that day', {
    field: ['body', 'effectiveFrom'],
    effectiveFrom,
  });

/** Use case: the regime from a later first day of a month, approved by a second user, audited. */
export async function scheduleTaxRegime(
  db: Queryable,
  changer: TaxChanger,
  body: ScheduleTaxRegimeRequest,
): Promise<TaxConfiguration> {
  refuseDate(body.effectiveFrom, await today(db, changer.branchId), 'regime');
  const approval = await approve(db, changer, body.approval);
  await withTransaction(db, async (tx) => {
    await holdTaxRules(tx);
    if ((await findRegimes(tx)).some((r) => r.effectiveFrom === body.effectiveFrom)) {
      throw changeExists(body.effectiveFrom);
    }
    const details = { regime: body.regime, effectiveFrom: body.effectiveFrom };
    const approvalId = await recordApproval(tx, approval, {
      requesterId: changer.userId,
      branchId: changer.branchId,
      subject: { type: 'tax_regime', id: null },
      details,
      ip: changer.actor.ip,
    });
    const id = await insertRegime(tx, { ...details, reason: approval.reason, approvalId, userId: changer.userId });
    await recordAuditEvent(tx, {
      actor: changer.actor,
      action: 'tax.regime_scheduled',
      entityId: id,
      data: { ...details, reason: approval.reason, approvalId },
    });
  });
  return getTaxConfiguration(db, changer.branchId);
}

/** Use case: a rate from a later day, approved by a second user, audited. */
export async function scheduleTaxRate(
  db: Queryable,
  changer: TaxChanger,
  body: ScheduleTaxRateRequest,
): Promise<TaxConfiguration> {
  refuseDate(body.effectiveFrom, await today(db, changer.branchId), 'rate');
  const approval = await approve(db, changer, body.approval);
  await withTransaction(db, async (tx) => {
    await holdTaxRules(tx);
    if ((await findRates(tx, body.kind)).some((r) => r.effectiveFrom === body.effectiveFrom)) {
      throw changeExists(body.effectiveFrom);
    }
    const details = {
      kind: body.kind,
      effectiveFrom: body.effectiveFrom,
      ratePercent: body.ratePercent,
      threshold: body.threshold,
    };
    const approvalId = await recordApproval(tx, approval, {
      requesterId: changer.userId,
      branchId: changer.branchId,
      subject: { type: 'tax_rate', id: null },
      details,
      ip: changer.actor.ip,
    });
    const id = await insertRate(tx, { ...details, reason: approval.reason, approvalId, userId: changer.userId });
    await recordAuditEvent(tx, {
      actor: changer.actor,
      action: 'tax.rate_scheduled',
      entityId: id,
      data: { ...details, reason: approval.reason, approvalId },
    });
  });
  return getTaxConfiguration(db, changer.branchId);
}

/** Use case: a regime or rate change withdrawn before it starts, approved by a second user, audited. */
export async function withdrawTaxChange(
  db: Queryable,
  changer: TaxChanger,
  change: { type: 'tax_regime' | 'tax_rate'; id: string },
  approvalInput: ApprovalInput,
): Promise<TaxConfiguration> {
  const find = async (q: Queryable) =>
    change.type === 'tax_regime'
      ? (await findRegimes(q)).find((r) => r.id === change.id)
      : (await findRates(q)).find((r) => r.id === change.id);
  const refuseStarted = async (q: Queryable) => {
    const found = await find(q);
    if (!found) throw new NotFoundError('No such tax change', { id: change.id });
    if (found.effectiveFrom <= (await today(q, changer.branchId))) {
      throw new AppError('TAX_CHANGE_STARTED', 'This tax change is already in force', {
        effectiveFrom: found.effectiveFrom,
      });
    }
    return found;
  };
  await refuseStarted(db);
  const approval = await approve(db, changer, approvalInput);
  await withTransaction(db, async (tx) => {
    await holdTaxRules(tx);
    const found = await refuseStarted(tx);
    const approvalId = await recordApproval(tx, approval, {
      requesterId: changer.userId,
      branchId: changer.branchId,
      subject: change,
      details: { ...found },
      ip: changer.actor.ip,
    });
    await (change.type === 'tax_regime' ? deleteRegime(tx, change.id) : deleteRate(tx, change.id));
    await recordAuditEvent(tx, {
      actor: changer.actor,
      action: 'tax.change_withdrawn',
      entityId: change.id,
      data: { type: change.type, change: found, reason: approval.reason, approvalId },
    });
  });
  return getTaxConfiguration(db, changer.branchId);
}

/**
 * Use case: the tax summary of a month, an Ethiopian fiscal year or a range (#140), every branch: for the tax adviser's
 * review.
 */
export async function getTaxSummary(db: Queryable, query: TaxSummaryQuery): Promise<TaxSummary> {
  const year = query.year as number;
  const period: TaxPeriod =
    query.period === 'range'
      ? { period: 'range', from: query.from as string, to: query.to as string }
      : query.period === 'fiscal_year'
        ? { period: 'fiscal_year', year }
        : { period: 'month', calendar: query.calendar, year, month: query.month as number };
  const { range, rows } = taxPeriodRows(period);
  const [sales, inputVat, byRate, regimes, turnoverRates] = await Promise.all([
    findDailySales(db, range.from, range.to),
    findDailyInputVat(db, range.from, range.to),
    findOutputVatByRate(db, range.from, range.to),
    findRegimes(db),
    findRates(db, 'turnover_tax'),
  ]);
  const summary = summarize(range, rows, sales, inputVat, { regimes, turnoverRates });
  const sum = (key: 'supplierInvoices' | 'creditNotes' | 'expenses') =>
    inputVat.reduce((total, day) => total.plus(Money.of(day[key])), Money.zero);
  return {
    ...summary,
    outputVatByRate: byRate,
    inputVat: {
      supplierInvoices: sum('supplierInvoices').toFixed(),
      creditNotes: sum('creditNotes').toFixed(),
      expenses: sum('expenses').toFixed(),
      total: summary.totals.inputVat,
    },
  };
}
