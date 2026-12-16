import {
  countedCash,
  expectedCash,
  Money,
  varianceNeedsNote,
  type CashDrawer,
  type CashDrawerListResponse,
  type CashMovementRequest,
  type CloseShiftRequest,
  type CreateCashDrawerRequest,
  type CurrentShiftResponse,
  type OpenShiftRequest,
  type Shift,
  type ShiftCashFlows,
  type ShiftListResponse,
  type ShiftQuery,
  type UpdateCashDrawerRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, type BranchRow, postingDate } from '../organization/index.js';
import { readSetting } from '../settings/index.js';
import { maySee, mayWork, showsExpected, type ShiftViewer } from './shift.policy.js';
import {
  closeShiftRow,
  drawerNameTaken,
  findDrawer,
  findDrawers,
  findMovements,
  findOpenShiftOf,
  findOpenShiftOfUser,
  findOpenShiftOnDrawer,
  findShift,
  findShifts,
  insertDocumentCash,
  type DocumentCashKind,
  insertDrawer,
  insertMovement,
  insertShift,
  lockShift,
  sumMovements,
  updateDrawer,
  type ShiftRow,
} from './shifts.repository.js';

/** Who acts on a shift, for the audit trail and the rules of `shift.policy.ts`. */
export type ShiftActor = AuditActor & ShiftViewer;

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

const fieldError = (field: string, message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', field], message, code: 'custom' }] });

// ---- Cash drawers ----

const drawerTaken = (name: string) =>
  new AppError('ALREADY_EXISTS', `The branch already has a drawer named ${name}`, { field: 'name' });

/** Use case: the branch's drawers, by name. */
export async function listDrawers(db: Queryable, branchId: string): Promise<CashDrawerListResponse> {
  return { drawers: await findDrawers(db, branchId) };
}

/** Use case: a new drawer of the branch (day.close). */
export async function createDrawer(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  input: CreateCashDrawerRequest,
): Promise<CashDrawer> {
  return withTransaction(db, async (tx) => {
    if (await drawerNameTaken(tx, branchId, input.name)) throw drawerTaken(input.name);
    const id = await insertDrawer(tx, { branchId, name: input.name, userId: actor.userId });
    const drawer = (await findDrawer(tx, branchId, id)) as CashDrawer;
    await recordAuditEvent(tx, { actor, action: 'cash_drawer.created', entityId: id, data: { drawer } });
    return drawer;
  });
}

/** Use case: rename a drawer or switch it off. A drawer in use stays on until its shift closes. */
export async function updateDrawerEntry(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  id: string,
  input: UpdateCashDrawerRequest,
): Promise<CashDrawer> {
  return withTransaction(db, async (tx) => {
    const before = await findDrawer(tx, branchId, id);
    if (!before) throw new NotFoundError('No such cash drawer', { id });
    if (input.name !== undefined && (await drawerNameTaken(tx, branchId, input.name, id))) {
      throw drawerTaken(input.name);
    }
    if (input.isActive === false && (await findOpenShiftOnDrawer(tx, id))) {
      throw fieldError('isActive', 'A shift is open on this drawer: close it first');
    }
    await updateDrawer(tx, id, input, actor.userId);
    const after = (await findDrawer(tx, branchId, id)) as CashDrawer;
    await recordAuditEvent(tx, { actor, action: 'cash_drawer.updated', entityId: id, data: { before, after } });
    return after;
  });
}

// ---- Shifts ----

/**
 * The cash flows of a shift, each summed from its own documents (ADR-0016). Sales and refunds come with #87 and
 * #92: until then a shift has none.
 */
async function cashFlows(db: Queryable, shift: ShiftRow): Promise<ShiftCashFlows> {
  return { openingFloat: shift.openingFloat, ...(await sumMovements(db, shift.id)) };
}

/** A shift as the viewer may read it: blind while open, unless they read every shift. */
async function present(db: Queryable, viewer: ShiftViewer, shift: ShiftRow): Promise<Shift> {
  const [flows, movements] = await Promise.all([cashFlows(db, shift), findMovements(db, shift.id)]);
  const shown = showsExpected(viewer, shift);
  const money = (value: string) => Money.of(value).toFixed();
  return {
    ...shift,
    payIns: money(flows.payIns),
    payOuts: money(flows.payOuts),
    cashSales: shown ? money(flows.cashSales) : null,
    cashRefunds: shown ? money(flows.cashRefunds) : null,
    cashExpenses: shown ? money(flows.cashExpenses) : null,
    cashReceived: shown ? money(flows.cashReceived) : null,
    expectedCash: shown ? (shift.expectedCash ?? expectedCash(flows).toFixed()) : null,
    movements,
  };
}

/** A shift the viewer may see, or not found (another user's shift is not even confirmed to exist). */
async function visibleShift(db: Queryable, viewer: ShiftViewer, branchId: string, id: string): Promise<ShiftRow> {
  const shift = await findShift(db, branchId, id);
  if (!shift || !maySee(viewer, { userId: shift.user.id })) throw new NotFoundError('No such shift', { id });
  return shift;
}

/** A shift the actor may work on, open: locked until the transaction ends. */
async function workableShift(db: Queryable, actor: ShiftActor, branchId: string, id: string): Promise<ShiftRow> {
  const found = await visibleShift(db, actor, branchId, id);
  if (!mayWork(actor, { userId: found.user.id })) {
    throw new AppError('FORBIDDEN', 'Only its cashier, or someone who closes the day, works on this shift', {
      permission: 'day.close',
    });
  }
  await lockShift(db, id);
  const shift = (await findShift(db, branchId, id)) as ShiftRow;
  if (shift.status !== 'open') throw new AppError('SHIFT_NOT_OPEN', `Shift ${shift.number} is closed`);
  return shift;
}

/** Use case: one shift's report. */
export async function getShift(db: Queryable, viewer: ShiftViewer, branchId: string, id: string): Promise<Shift> {
  return present(db, viewer, await visibleShift(db, viewer, branchId, id));
}

/** Use case: the signed-in user's open shift at this branch, if any. */
export async function currentShift(
  db: Queryable,
  viewer: ShiftViewer,
  branchId: string,
): Promise<CurrentShiftResponse> {
  const shift = await findOpenShiftOf(db, branchId, viewer.userId);
  return { shift: shift ? await present(db, viewer, shift) : null };
}

/** Use case: the branch's shifts, newest first; a cashier sees only their own. */
export async function listShifts(
  db: Queryable,
  viewer: ShiftViewer,
  branchId: string,
  query: ShiftQuery,
): Promise<ShiftListResponse> {
  return findShifts(db, branchId, query, viewer.readsAll ? null : viewer.userId);
}

const alreadyOpen = (reason: 'drawer' | 'user', number: string) =>
  new AppError(
    'SHIFT_ALREADY_OPEN',
    reason === 'drawer' ? `Shift ${number} is open on this drawer` : `You already have shift ${number} open`,
    { reason, number },
  );

/** A concurrent opening that ran into a one-open-shift index, as what it was already open for. */
function openedConcurrently(error: unknown): 'drawer' | 'user' | null {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code !== '23505') return null;
  if (constraint === 'shift_one_open_per_drawer') return 'drawer';
  if (constraint === 'shift_one_open_per_user') return 'user';
  return null;
}

/**
 * Use case: open a shift on an active drawer of the branch, with a float. One open shift per drawer and per user:
 * the partial unique indexes decide between two openings at the same moment, so the loser gets the same answer as
 * if it had come second.
 */
export async function openShift(
  db: Queryable,
  actor: ShiftActor,
  branchId: string,
  input: OpenShiftRequest,
  now = new Date(),
): Promise<Shift> {
  const branch = await branchOf(db, branchId);
  try {
    const id = await withTransaction(db, async (tx) => {
      const drawer = await findDrawer(tx, branchId, input.drawerId);
      if (!drawer?.isActive) throw fieldError('drawerId', 'Not an active cash drawer of this branch');
      const mine = await findOpenShiftOfUser(tx, actor.userId);
      if (mine) throw alreadyOpen('user', mine);
      const taken = await findOpenShiftOnDrawer(tx, drawer.id);
      if (taken) throw alreadyOpen('drawer', taken);
      const date = await postingDate(tx, branch, now);
      const { number } = await nextDocumentNumber(tx, { branch, docType: 'SHF', businessDate: date });
      const openingFloat = Money.of(input.openingFloat).toFixed();
      const shiftId = await insertShift(tx, {
        number,
        branchId,
        drawerId: drawer.id,
        userId: actor.userId,
        businessDate: date,
        openingFloat,
      });
      await recordAuditEvent(tx, {
        actor,
        action: 'shift.opened',
        entityId: shiftId,
        data: { number, drawer: drawer.name, openingFloat },
      });
      return shiftId;
    });
    return await getShift(db, actor, branchId, id);
  } catch (error) {
    const reason = openedConcurrently(error);
    if (!reason) throw error;
    const number =
      (reason === 'user'
        ? await findOpenShiftOfUser(db, actor.userId)
        : await findOpenShiftOnDrawer(db, input.drawerId)) ?? '';
    throw alreadyOpen(reason, number);
  }
}

/**
 * Use case: cash paid into or out of the shift's drawer, with a reason. A pay-out cannot take more than the drawer
 * should hold.
 */
export async function moveCash(
  db: Queryable,
  actor: ShiftActor,
  branchId: string,
  shiftId: string,
  input: CashMovementRequest,
): Promise<Shift> {
  await withTransaction(db, async (tx) => {
    const shift = await workableShift(tx, actor, branchId, shiftId);
    const amount = Money.of(input.amount);
    if (input.kind === 'pay_out') {
      const available = expectedCash(await cashFlows(tx, shift));
      if (amount.greaterThan(available)) {
        throw new AppError('CASH_INSUFFICIENT', 'The drawer should not hold that much cash', {
          available: available.toFixed(),
        });
      }
    }
    const id = await insertMovement(tx, {
      shiftId,
      kind: input.kind,
      amount: amount.toFixed(),
      reason: input.reason,
      userId: actor.userId,
    });
    await recordAuditEvent(tx, {
      actor,
      action: input.kind === 'pay_in' ? 'shift.paid_in' : 'shift.paid_out',
      entityId: shiftId,
      data: { number: shift.number, movementId: id, amount: amount.toFixed(), reason: input.reason },
    });
  });
  return getShift(db, actor, branchId, shiftId);
}

/**
 * Use case: close a shift with its blind count. The expected cash is derived from the shift's documents now, under
 * the shift's lock, and recorded with the count and the variance (counted − expected). Beyond
 * `shift.variance_note_threshold` the variance needs a note.
 */
export async function closeShift(
  db: Queryable,
  actor: ShiftActor,
  branchId: string,
  shiftId: string,
  input: CloseShiftRequest,
): Promise<Shift> {
  await withTransaction(db, async (tx) => {
    const shift = await workableShift(tx, actor, branchId, shiftId);
    const expected = expectedCash(await cashFlows(tx, shift));
    const counted = countedCash(input.denominations);
    const variance = counted.minus(expected);
    const threshold = await readSetting(tx, 'shift.variance_note_threshold', branchId);
    if (varianceNeedsNote(variance, threshold) && !input.varianceNote) {
      throw new AppError('VARIANCE_NOTE_REQUIRED', 'The count differs from the expected cash: add a note');
    }
    const denominations = Object.fromEntries(Object.entries(input.denominations).filter(([, count]) => count > 0));
    await closeShiftRow(tx, shiftId, {
      closedBy: actor.userId,
      denominations,
      countedCash: counted.toFixed(),
      expectedCash: expected.toFixed(),
      variance: variance.toFixed(),
      varianceNote: input.varianceNote,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'shift.closed',
      entityId: shiftId,
      data: {
        number: shift.number,
        counted: counted.toFixed(),
        expected: expected.toFixed(),
        variance: variance.toFixed(),
        varianceNote: input.varianceNote,
      },
    });
  });
  return getShift(db, actor, branchId, shiftId);
}

/**
 * For the counter (#87): the open shift a sale by this user at this branch belongs to. Nobody sells without one.
 * Call it inside the sale's transaction.
 */
export async function requireOpenShift(db: Queryable, branchId: string, userId: string): Promise<{ id: string }> {
  const shift = await findOpenShiftOf(db, branchId, userId);
  if (!shift) throw new AppError('SHIFT_NOT_OPEN', 'Open a shift before selling');
  return { id: shift.id };
}

/**
 * For sales, refunds and drawer expenses: the cash a document takes into, or pays out of, the drawer of its open shift, recorded in
 * the shift's own cash ledger in the document's transaction (ADR-0016 §5). Nothing is recorded for no cash.
 */
export async function recordShiftCash(
  db: Queryable,
  entry: { shiftId: string; kind: DocumentCashKind; amount: Money; docType: string; docId: string; userId: string },
): Promise<void> {
  if (entry.amount.isZero()) return;
  await insertDocumentCash(db, { ...entry, amount: entry.amount.toFixed() });
}

/**
 * For voids (#92): whether a shift of the branch is open. It is locked until the transaction ends, so a close waits
 * for the void, and the void's refund lands in an open drawer.
 */
export async function shiftStaysOpen(db: Queryable, branchId: string, shiftId: string): Promise<boolean> {
  await lockShift(db, shiftId);
  return (await findShift(db, branchId, shiftId))?.status === 'open';
}

/**
 * For expenses paid from the counter drawer (#127): the recorder's open shift at the branch, locked so a close waits
 * for the expense, once it is sure the drawer holds the cash. Record the cash with `recordShiftCash` (`expense`).
 */
export async function drawerShiftFor(
  db: Queryable,
  entry: { branchId: string; userId: string; amount: Money },
): Promise<{ id: string }> {
  const open = await findOpenShiftOf(db, entry.branchId, entry.userId);
  if (!open) throw new AppError('SHIFT_NOT_OPEN', 'Open a shift to pay from the drawer');
  await lockShift(db, open.id);
  const shift = (await findShift(db, entry.branchId, open.id)) as ShiftRow;
  if (shift.status !== 'open') throw new AppError('SHIFT_NOT_OPEN', `Shift ${shift.number} is closed`);
  const available = expectedCash(await cashFlows(db, shift));
  if (entry.amount.greaterThan(available)) {
    throw new AppError('CASH_INSUFFICIENT', 'The drawer should not hold that much cash', {
      available: available.toFixed(),
    });
  }
  return { id: shift.id };
}

/**
 * For a customer payment taken at the counter (#128): the taker's open shift at the branch, locked so a close waits
 * for the payment. Record its cash with `recordShiftCash` (`customer_payment`).
 */
export async function counterShiftFor(
  db: Queryable,
  entry: { branchId: string; userId: string },
): Promise<{ id: string }> {
  const open = await findOpenShiftOf(db, entry.branchId, entry.userId);
  if (!open) throw new AppError('SHIFT_NOT_OPEN', 'Open a shift to take a payment at the counter');
  await lockShift(db, open.id);
  const shift = (await findShift(db, entry.branchId, open.id)) as ShiftRow;
  if (shift.status !== 'open') throw new AppError('SHIFT_NOT_OPEN', `Shift ${shift.number} is closed`);
  return { id: shift.id };
}

/**
 * For a voided drawer document: an expense's cash goes back into the drawer (#127), a customer payment's comes out
 * of it (#128), while its shift is open. A closed shift was counted as it was, so nothing moves then. Says whether
 * the cash moved.
 */
export async function returnToDrawer(
  db: Queryable,
  entry: {
    branchId: string;
    shiftId: string;
    userId: string;
    kind: 'expense_void' | 'customer_payment_void';
    amount: Money;
    docType: string;
    docId: string;
  },
): Promise<boolean> {
  if (!(await shiftStaysOpen(db, entry.branchId, entry.shiftId))) return false;
  await insertDocumentCash(db, {
    shiftId: entry.shiftId,
    kind: entry.kind,
    amount: entry.amount.toFixed(),
    docType: entry.docType,
    docId: entry.docId,
    userId: entry.userId,
  });
  return true;
}
