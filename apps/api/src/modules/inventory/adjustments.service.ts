import {
  businessDate,
  type CreateStockAdjustmentRequest,
  type StockAdjustment,
  type StockAdjustmentListResponse,
  type StockAdjustmentQuery,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import {
  adjustmentLimit,
  recordApproval,
  verifyApproval,
  type ApprovalClient,
  type VerifiedApproval,
} from '../approvals/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { unitsByIds } from '../catalogue/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, type BranchRow, postingDate } from '../organization/index.js';
import { adjustmentLineProblem, adjustmentValue, needsApproval } from './adjustment.policy.js';
import {
  findAdjustmentHeader,
  findAdjustmentLines,
  findAdjustmentLots,
  findAdjustments,
  findBatchStatuses,
  insertAdjustment,
  insertAdjustmentLines,
  lotAtKey,
} from './adjustments.repository.js';
import { batchKey, findLastLotCosts, newIds } from './ledger.repository.js';
import { postMovements, receiveStock } from './ledger.service.js';

/** Who adjusts, from where, and whether they see costs (costs.view). */
export interface AdjustmentActor extends AuditActor {
  userId: string;
  canSeeCosts: boolean;
}

const APPROVER = 'inventory.adjust_approve';

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

type Line = CreateStockAdjustmentRequest['lines'][number];

/** A checked line: what moves, at what cost; `lotId` null for found stock that becomes a new lot. */
interface CheckedLine {
  input: Line;
  productId: string;
  lotId: string | null;
  baseQuantity: number;
  unitCost: string;
}

/**
 * Checks every line against the branch as it is now and prices it: an existing lot at its own cost, found stock
 * of a new batch at the product's last bought cost at the branch (0 if it was never bought), so a find cannot
 * set its own value.
 */
async function checkLines(
  db: Queryable,
  branch: BranchRow,
  lines: readonly Line[],
  today: string,
): Promise<CheckedLine[]> {
  const [locations, units] = await Promise.all([
    findBranchLocations(db, branch.id),
    unitsByIds(
      db,
      lines.map((line) => line.productUnitId),
    ),
  ]);
  const locationById = new Map(locations.filter((l) => l.isActive).map((l) => [l.id, l]));
  const unitById = new Map(units.map((unit) => [unit.unitId, unit]));
  const existing = lines.filter((line) => line.lotId !== null);
  const found = lines.flatMap((line) => {
    const unit = unitById.get(line.productUnitId);
    return line.lotId === null && unit ? [{ line, productId: unit.productId }] : [];
  });
  const [lots, batchStatuses, lastCosts] = await Promise.all([
    findAdjustmentLots(
      db,
      branch.id,
      existing.map((line) => ({ lotId: line.lotId as string, locationId: line.locationId })),
    ),
    findBatchStatuses(
      db,
      found.map(({ line, productId }) => ({
        productId,
        batchNo: line.batchNo as string,
        expiryDate: line.expiry?.date as string,
      })),
    ),
    findLastLotCosts(db, branch.id, [...new Set(found.map(({ productId }) => productId))]),
  ]);
  return lines.map((line, index) => {
    const unit = unitById.get(line.productUnitId);
    const existingLot = line.lotId !== null ? lots.get(lotAtKey(line.lotId, line.locationId)) : undefined;
    const newBatch =
      line.lotId === null && unit
        ? {
            productId: unit.productId,
            expiryDate: line.expiry?.date as string,
            batchStatus:
              batchStatuses.get(
                batchKey({
                  productId: unit.productId,
                  batchNo: line.batchNo as string,
                  expiryDate: line.expiry?.date as string,
                }),
              ) ?? 'ok',
            available: 0,
          }
        : undefined;
    const lot = existingLot ?? newBatch;
    const problem = adjustmentLineProblem(
      { lot, location: locationById.get(line.locationId), unit, mfgDate: line.mfgDate, quantity: line.quantity },
      today,
    );
    if (problem) {
      const field = problem.field === 'lotId' && line.lotId === null ? 'batchNo' : problem.field;
      throw fieldError(problem.message, ['lines', index, field]);
    }
    const product = (lot as { productId: string }).productId;
    return {
      input: line,
      productId: product,
      lotId: line.lotId,
      baseQuantity: line.quantity * (unit as { factor: number }).factor,
      unitCost: existingLot?.unitCost ?? lastCosts.get(product) ?? '0',
    };
  });
}

/** Use case: one adjustment of the signed-in branch, costs only for those who may see them. */
export async function getStockAdjustment(
  db: Queryable,
  branchId: string,
  adjustmentId: string,
  canSeeCosts: boolean,
): Promise<StockAdjustment> {
  const header = await findAdjustmentHeader(db, branchId, adjustmentId);
  if (!header) throw new NotFoundError('No such stock adjustment', { id: adjustmentId });
  const lines = await findAdjustmentLines(db, adjustmentId);
  return {
    ...header,
    value: canSeeCosts ? header.value : null,
    lines: lines.map((line) => ({
      ...line,
      unitCost: canSeeCosts ? line.unitCost : null,
      value: canSeeCosts ? line.value : null,
    })),
  };
}

/** Use case: the branch's adjustments, newest first. */
export async function listStockAdjustments(
  db: Queryable,
  branchId: string,
  query: StockAdjustmentQuery,
  canSeeCosts: boolean,
): Promise<StockAdjustmentListResponse> {
  const { adjustments, total } = await findAdjustments(db, branchId, query);
  return {
    adjustments: adjustments.map((adjustment) => ({ ...adjustment, value: canSeeCosts ? adjustment.value : null })),
    total,
  };
}

function approvalRequired(): AppError {
  return new AppError(
    'APPROVAL_REQUIRED',
    'This adjustment is above your limit: someone with inventory.adjust_approve approves it',
    { permission: APPROVER },
  );
}

/**
 * Use case: adjust stock (FR-INV-4), posted at once. The lines are checked and valued at lot cost; above the user's
 * limit a second user approves at the same terminal (verified before the transaction, so wrong attempts count
 * even though nothing is posted). Then, in one transaction: the approval, the adjustment, a new lot for each find
 * of a batch the branch had no lot of (source `found`), and an `adjustment` movement per line. Stock that is not
 * there fails the whole adjustment.
 */
export async function createStockAdjustment(
  db: Queryable,
  context: { limiter: AttemptLimiter; client: ApprovalClient },
  actor: AdjustmentActor,
  branchId: string,
  input: CreateStockAdjustmentRequest,
  now = new Date(),
): Promise<StockAdjustment> {
  const branch = await branchOf(db, branchId);
  const today = businessDate(now, branch.timeZone);
  const limit = await adjustmentLimit(db, actor.userId);
  let approval: VerifiedApproval | null = null;
  if (needsApproval(adjustmentValue(await checkLines(db, branch, input.lines, today)), limit)) {
    if (!input.approval) throw approvalRequired();
    approval = await verifyApproval(db, context.limiter, context.client, {
      requesterId: actor.userId,
      branchId,
      permission: APPROVER,
      input: input.approval,
    });
  }
  const id = await withTransaction(db, async (tx) => {
    const date = await postingDate(tx, branch, now);
    const lines = await checkLines(tx, branch, input.lines, date);
    const value = adjustmentValue(lines);
    if (needsApproval(value, limit) && !approval) throw approvalRequired();
    const [adjustmentId, ...lineIds] = (await newIds(tx, lines.length + 1)) as [string, ...string[]];
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'ADJ', businessDate: date });
    const approvalId = approval
      ? await recordApproval(tx, approval, {
          requesterId: actor.userId,
          branchId,
          subject: { type: 'stock_adjustment', id: adjustmentId },
          details: { number, reason: input.reason, value: value.toString() },
          ip: actor.ip,
        })
      : null;
    await insertAdjustment(tx, {
      id: adjustmentId,
      number,
      branchId,
      reason: input.reason,
      note: input.note,
      businessDate: date,
      value: value.toString(),
      approvalId,
      userId: actor.userId,
    });
    const found = lines.flatMap((line, index) => (line.lotId === null ? [{ line, id: lineIds[index] as string }] : []));
    const foundLotIds =
      found.length === 0
        ? []
        : await receiveStock(tx, {
            branchId,
            businessDate: date,
            docType: 'ADJ',
            docId: adjustmentId,
            source: 'found',
            movementType: 'adjustment',
            userId: actor.userId,
            lines: found.map(({ line, id: lineId }) => ({
              productId: line.productId,
              batchNo: line.input.batchNo as string,
              expiry: line.input.expiry as NonNullable<Line['expiry']>,
              mfgDate: line.input.mfgDate,
              locationId: line.input.locationId,
              baseQuantity: line.baseQuantity,
              unitCost: line.unitCost,
              docLineId: lineId,
            })),
          });
    const foundLot = new Map(found.map(({ id: lineId }, index) => [lineId, foundLotIds[index] as string]));
    const rows = lines.map((line, index) => {
      const lineId = lineIds[index] as string;
      return {
        id: lineId,
        lotId: line.lotId ?? (foundLot.get(lineId) as string),
        locationId: line.input.locationId,
        productUnitId: line.input.productUnitId,
        quantity: line.input.quantity,
        baseQuantity: line.baseQuantity,
        unitCost: line.unitCost,
      };
    });
    await insertAdjustmentLines(tx, adjustmentId, rows);
    const existing = rows.filter((_row, index) => lines[index]?.lotId !== null);
    if (existing.length > 0) {
      await postMovements(
        tx,
        existing.map((row) => ({
          branchId,
          lotId: row.lotId,
          locationId: row.locationId,
          qtyDelta: row.baseQuantity,
          movementType: 'adjustment' as const,
          unitCost: row.unitCost,
          docType: 'ADJ',
          docId: adjustmentId,
          docLineId: row.id,
          businessDate: date,
        })),
        actor.userId,
      );
    }
    await recordAuditEvent(tx, {
      actor,
      action: 'stock_adjustment.posted',
      entityId: adjustmentId,
      data: {
        number,
        reason: input.reason,
        lines: rows.length,
        baseUnitsIn: rows.reduce((total, row) => total + Math.max(row.baseQuantity, 0), 0),
        baseUnitsOut: rows.reduce((total, row) => total - Math.min(row.baseQuantity, 0), 0),
        value: value.toString(),
        approvalId,
      },
    });
    return adjustmentId;
  });
  return getStockAdjustment(db, branchId, id, actor.canSeeCosts);
}
