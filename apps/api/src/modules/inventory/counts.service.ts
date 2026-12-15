import {
  businessDate,
  Money,
  type CreateStockCountRequest,
  type PermissionCode,
  type RecordStockCountRequest,
  type StockCount,
  type StockCountLineListResponse,
  type StockCountLineQuery,
  type StockCountListResponse,
  type StockCountQuery,
  type StockCountSummary,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { unitsByIds } from '../catalogue/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, postingDate } from '../organization/index.js';
import {
  assertCanCount,
  assertMayCancel,
  assertMayReview,
  countKind,
  controlledSignOffProblem,
  countMovement,
  maySeeExpected,
} from './count.policy.js';
import {
  categoryExists,
  findChosenProducts,
  findCountHeader,
  findCountLines,
  findCounters,
  findCounts,
  findControlledVariances,
  findCountTotals,
  findExistingProducts,
  findLotsInScope,
  findOverlappingCount,
  findPostingLines,
  insertCount,
  insertScopeLines,
  lockBranchCounts,
  markControlledSignedOff,
  markCountCancelled,
  markCountPosted,
  markCountReopened,
  markCountSubmitted,
  setPostedLines,
  upsertCountedLines,
  type CountHeader,
} from './counts.repository.js';
import { postMovements } from './ledger.service.js';

/** Who works on a count: what they may see depends on their permissions. */
export interface CountActor extends AuditActor {
  userId: string;
  permissions: readonly PermissionCode[];
}

const canSeeCosts = (permissions: readonly PermissionCode[]) => permissions.includes('costs.view');

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

function summary(header: CountHeader): StockCountSummary {
  return {
    id: header.id,
    number: header.number,
    status: header.status,
    kind: countKind({
      locationId: header.location?.id ?? null,
      categoryId: header.category?.id ?? null,
      products: header.products,
    }),
    location: header.location,
    category: header.category,
    products: header.products,
    lines: header.lines,
    counted: header.counted,
    createdBy: header.createdBy,
    createdAt: header.createdAt,
    postedDate: header.postedDate,
  };
}

async function headerOf(db: Queryable, branchId: string, countId: string, lock = false): Promise<CountHeader> {
  const header = await findCountHeader(db, branchId, countId, lock);
  if (!header) throw new NotFoundError('No such stock count', { id: countId });
  return header;
}

const personTime = (name: string | null, at: string | null) => (at === null ? null : { name, at });

/** Use case: one count of the signed-in branch; its variances only once counting is finished, to reviewers. */
export async function getStockCount(
  db: Queryable,
  branchId: string,
  countId: string,
  permissions: readonly PermissionCode[],
): Promise<StockCount> {
  const header = await headerOf(db, branchId, countId);
  const showReview = maySeeExpected(header.status, permissions);
  const [chosenProducts, counters, totals, controlledVariances] = await Promise.all([
    findChosenProducts(db, countId),
    findCounters(db, countId),
    showReview ? findCountTotals(db, countId) : Promise.resolve(null),
    showReview && header.controlledLines > 0 ? findControlledVariances(db, countId) : Promise.resolve(null),
  ]);
  const withCost = canSeeCosts(permissions);
  return {
    ...summary(header),
    note: header.note,
    chosenProducts,
    submitted: personTime(header.submittedBy, header.submittedAt),
    reopenReason: header.reopenReason,
    posted: personTime(header.postedBy, header.postedAt),
    cancelled: personTime(header.cancelledBy, header.cancelledAt),
    cancelReason: header.cancelReason,
    counters: counters.map((counter) => counter.name),
    review: totals && {
      variances: totals.variances,
      unitsIn: totals.unitsIn,
      unitsOut: totals.unitsOut,
      valueIn: withCost ? totals.valueIn : null,
      valueOut: withCost ? totals.valueOut : null,
    },
    controlled: {
      lines: header.controlledLines,
      variances: controlledVariances,
      signOff:
        header.controlledSignedOffAt === null
          ? null
          : { by: header.controlledSignedOffBy, at: header.controlledSignedOffAt, note: header.controlledSignOffNote },
    },
  };
}

/** Use case: the branch's counts, newest first. */
export async function listStockCounts(
  db: Queryable,
  branchId: string,
  query: StockCountQuery,
): Promise<StockCountListResponse> {
  const { counts, total } = await findCounts(db, branchId, query);
  return { counts: counts.map(summary), total };
}

/**
 * Use case: a page of a count's lines. While it is being counted it is blind: what the ledger holds is not shown,
 * so nobody counts towards a number.
 */
export async function listStockCountLines(
  db: Queryable,
  branchId: string,
  countId: string,
  query: StockCountLineQuery,
  permissions: readonly PermissionCode[],
): Promise<StockCountLineListResponse> {
  const header = await headerOf(db, branchId, countId);
  const showExpected = maySeeExpected(header.status, permissions);
  if (query.show === 'variance' && !showExpected) {
    const message = 'Variances are shown to reviewers once counting is finished';
    throw new ValidationError(message, { issues: [{ path: ['query', 'show'], message, code: 'custom' }] });
  }
  const withCost = showExpected && canSeeCosts(permissions);
  const { lines, total } = await findCountLines(db, countId, query);
  return {
    lines: lines.map((line) => ({
      ...line,
      expectedQty: showExpected ? line.expectedQty : null,
      variance: showExpected ? line.variance : null,
      unitCost: withCost ? line.unitCost : null,
      varianceValue: withCost ? line.varianceValue : null,
    })),
    total,
  };
}

function overlap(number: string): AppError {
  return new AppError(
    'STOCK_COUNT_OVERLAP',
    `Count ${number} is already counting some of these lots: finish or cancel it first`,
    { number },
  );
}

/**
 * Use case: start a count (FR-INV-5) of the branch, at a location or all of them, for every product, a category,
 * or chosen products. It lists every lot the branch holds in that scope now; lots found that it does not list are
 * added as they are counted. Two unfinished counts never cover the same lot at the same location.
 */
export async function createStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  input: CreateStockCountRequest,
  now = new Date(),
): Promise<StockCount> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  if (input.locationId !== null) {
    const locations = await findBranchLocations(db, branchId);
    if (!locations.some((location) => location.id === input.locationId && location.isActive)) {
      throw fieldError('No such active location at this branch', ['locationId']);
    }
  }
  if (input.categoryId !== null && !(await categoryExists(db, input.categoryId))) {
    throw fieldError('No such category', ['categoryId']);
  }
  const existing = await findExistingProducts(db, input.productIds);
  const missing = input.productIds.findIndex((productId) => !existing.has(productId));
  if (missing >= 0) throw fieldError('No such product', ['productIds', missing]);
  const id = await withTransaction(db, async (tx) => {
    await lockBranchCounts(tx, branchId);
    const { number } = await nextDocumentNumber(tx, {
      branch,
      docType: 'CNT',
      businessDate: businessDate(now, branch.timeZone),
    });
    const countId = await insertCount(tx, { ...input, number, branchId, userId: actor.userId });
    const lines = await insertScopeLines(tx, countId);
    const other = await findOverlappingCount(tx, countId);
    if (other) throw overlap(other);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.created',
      entityId: countId,
      data: {
        number,
        locationId: input.locationId,
        categoryId: input.categoryId,
        products: input.productIds.length,
        lines,
      },
    });
    return countId;
  });
  return getStockCount(db, branchId, id, actor.permissions);
}

/**
 * Use case: record counts, in any active unit of the product, kept in base units. Counting a lot again replaces
 * the earlier count; a lot in scope that the count did not list (stock found where the ledger has none) is added.
 */
export async function recordStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
  input: RecordStockCountRequest,
): Promise<StockCount> {
  await withTransaction(db, async (tx) => {
    await lockBranchCounts(tx, branchId);
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('count', header.status);
    const [lots, units] = await Promise.all([
      findLotsInScope(tx, countId, input.lines),
      unitsByIds(
        tx,
        input.lines.map((line) => line.productUnitId),
      ),
    ]);
    const unitById = new Map(units.map((unit) => [unit.unitId, unit]));
    const lines = input.lines.map((line, index) => {
      const lot = lots.get(`${line.lotId}|${line.locationId}`);
      if (!lot) throw fieldError('This lot at this location is not in the count', ['lines', index, 'lotId']);
      const unit = unitById.get(line.productUnitId);
      if (!unit || unit.productId !== lot.productId || !unit.unitActive) {
        throw fieldError("Not an active unit of the lot's product", ['lines', index, 'productUnitId']);
      }
      return { lotId: line.lotId, locationId: line.locationId, countedQty: line.quantity * unit.factor };
    });
    await upsertCountedLines(tx, countId, lines, actor.userId);
    const other = await findOverlappingCount(tx, countId);
    if (other) throw overlap(other);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.counted',
      entityId: countId,
      data: { number: header.number, lines: lines.length },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}

/** Use case: finish counting and send the count for review; every line must be counted (0 if nothing is there). */
export async function submitStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
): Promise<StockCount> {
  await withTransaction(db, async (tx) => {
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('submit', header.status);
    if (header.lines === 0 || header.counted < header.lines) {
      const message =
        header.lines === 0
          ? 'Nothing has been counted'
          : `${header.lines - header.counted} of ${header.lines} lines are not counted: enter 0 where nothing is there`;
      throw new AppError('STOCK_COUNT_NOT_VALID', message, {
        issues: [{ message, uncounted: header.lines - header.counted }],
      });
    }
    await markCountSubmitted(tx, countId, actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.submitted',
      entityId: countId,
      data: { number: header.number, lines: header.lines },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}

/** Use case: a reviewer sends a submitted count back for a recount, saying why. */
export async function reopenStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
  reason: string,
): Promise<StockCount> {
  await withTransaction(db, async (tx) => {
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('reopen', header.status);
    await markCountReopened(tx, countId, reason);
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.reopened',
      entityId: countId,
      data: { number: header.number, reason },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}

/**
 * Use case: a pharmacist (rx.controlled) signs off the controlled medicines of a submitted count (R4, #114): the
 * count is posted only then. They neither started nor counted it, and explain any controlled line that differs from
 * the ledger. Sending the count back for a recount clears the sign-off.
 */
export async function signOffControlledCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
  note: string | null,
): Promise<StockCount> {
  await withTransaction(db, async (tx) => {
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('sign_off', header.status);
    const [counters, variances] = await Promise.all([findCounters(tx, countId), findControlledVariances(tx, countId)]);
    const problem = controlledSignOffProblem({
      signerId: actor.userId,
      startedBy: header.createdById,
      counterIds: counters.map((counter) => counter.id),
      controlledLines: header.controlledLines,
      controlledVariances: variances,
      note,
    });
    if (problem?.code === 'STOCK_COUNT_REVIEWER') throw new AppError('STOCK_COUNT_REVIEWER', problem.message);
    if (problem) throw fieldError(problem.message, problem.code === 'NOTE_REQUIRED' ? ['note'] : []);
    await markControlledSignedOff(tx, countId, { userId: actor.userId, note });
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.controlled_signed_off',
      entityId: countId,
      data: { number: header.number, lines: header.controlledLines, variances, note },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}

/**
 * Use case: post a reviewed count. Someone who neither started nor counted it makes the ledger agree with it: one
 * `count` movement per line that differs, at lot cost, reconciled with what moved since the line was counted (the
 * branch keeps selling during a count). The expected quantities and costs are kept on the lines as posted.
 */
export async function postStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
  now = new Date(),
): Promise<StockCount> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  await withTransaction(db, async (tx) => {
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('post', header.status);
    if (header.controlledLines > 0 && header.controlledSignedOffAt === null) {
      throw new AppError(
        'CONTROLLED_SIGN_OFF_REQUIRED',
        'A pharmacist signs off the controlled medicines of this count before it is posted',
        { lines: header.controlledLines },
      );
    }
    const date = await postingDate(tx, branch, now);
    const counters = await findCounters(tx, countId);
    assertMayReview(
      actor.userId,
      header.createdById,
      counters.map((counter) => counter.id),
    );
    const lines = await findPostingLines(tx, countId);
    const issues: { lineId: string; message: string }[] = [];
    const posted = lines.map((line) => {
      const counted = line.counted as number;
      const expected = line.expected as number;
      const movement = countMovement({ counted, expected, balance: line.balance });
      if ('problem' in movement) issues.push({ lineId: line.id, message: movement.problem });
      return { ...line, expected, variance: 'variance' in movement ? movement.variance : 0 };
    });
    if (issues.length > 0) {
      throw new AppError(
        'STOCK_COUNT_NOT_VALID',
        'Some lines sold more since they were counted than the count found: send it back for a recount',
        { issues },
      );
    }
    await setPostedLines(tx, posted);
    const moving = posted.filter((line) => line.variance !== 0);
    if (moving.length > 0) {
      await postMovements(
        tx,
        moving.map((line) => ({
          branchId,
          lotId: line.lotId,
          locationId: line.locationId,
          qtyDelta: line.variance,
          movementType: 'count' as const,
          unitCost: line.unitCost,
          docType: 'CNT',
          docId: countId,
          docLineId: line.id,
          businessDate: date,
        })),
        actor.userId,
      );
    }
    await markCountPosted(tx, countId, { userId: actor.userId, businessDate: date });
    const value = (sign: 1 | -1) =>
      Money.sum(
        moving
          .filter((line) => Math.sign(line.variance) === sign)
          .map((line) => Money.of(line.unitCost).times(Math.abs(line.variance))),
      ).toString();
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.posted',
      entityId: countId,
      data: {
        number: header.number,
        lines: posted.length,
        variances: moving.length,
        baseUnitsIn: moving.reduce((total, line) => total + Math.max(line.variance, 0), 0),
        baseUnitsOut: moving.reduce((total, line) => total - Math.min(line.variance, 0), 0),
        valueIn: value(1),
        valueOut: value(-1),
      },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}

/** Use case: cancel an unfinished count, saying why; nothing it counted reaches the ledger. */
export async function cancelStockCount(
  db: Queryable,
  actor: CountActor,
  branchId: string,
  countId: string,
  reason: string,
): Promise<StockCount> {
  await withTransaction(db, async (tx) => {
    const header = await headerOf(tx, branchId, countId, true);
    assertCanCount('cancel', header.status);
    assertMayCancel(header.status, actor.permissions);
    await markCountCancelled(tx, countId, { userId: actor.userId, reason });
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_count.cancelled',
      entityId: countId,
      data: { number: header.number, status: header.status, reason },
    });
  });
  return getStockCount(db, branchId, countId, actor.permissions);
}
