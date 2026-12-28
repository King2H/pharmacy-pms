import {
  type Attachment,
  type CreateExpenseCategoryRequest,
  type Expense,
  type ExpenseCategory,
  type ExpenseCategoryListResponse,
  type ExpenseCategoryQuery,
  type ExpenseListResponse,
  type ExpenseQuery,
  Money,
  type RecordExpenseRequest,
  type UpdateExpenseCategoryRequest,
  type VoidExpenseRequest,
} from '@pms/shared';
import { findKeyedDocument, replayedDocument, requestHash } from '../../db/idempotency.js';
import { withTransaction, type Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import type { ApprovalClient } from '../approvals/index.js';
import { checkFile, findAttachmentContent, findAttachments, storeAttachment } from '../attachments/index.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { approveReferenceReuse, claimReferences, paidScope } from '../finance/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findClosedThrough, type BranchRow, postingDate } from '../organization/index.js';
import { drawerShiftFor, recordShiftCash, returnToDrawer } from '../shifts/index.js';
import { drawerOnlyRefusal, type ExpenseRecorder, maySeeExpense, voidRefusal } from './expenses.policy.js';
import {
  categoryTaken,
  findCategories,
  findCategory,
  findExpense,
  findExpenses,
  insertCategory,
  insertExpense,
  markExpenseVoided,
  updateCategory,
} from './expenses.repository.js';

export type { ExpenseRecorder } from './expenses.policy.js';

const fieldError = (message: string, field: string) =>
  new ValidationError(message, { issues: [{ path: ['body', field], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

// Categories

const categoryTakenError = (field: 'code' | 'nameEn') =>
  new AppError('ALREADY_EXISTS', `An expense category with this ${field} exists`, { field });

/** A concurrent insert or update that ran into a unique index, as the field it guards. */
function takenByConstraint(error: unknown): 'code' | 'nameEn' | null {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code !== '23505') return null;
  if (constraint === 'expense_category_code_key') return 'code';
  if (constraint === 'expense_category_name_key') return 'nameEn';
  return null;
}

/** Use case: expense categories by name, filtered by keyword. */
export async function listExpenseCategories(
  db: Queryable,
  query: ExpenseCategoryQuery,
): Promise<ExpenseCategoryListResponse> {
  return { categories: await findCategories(db, query) };
}

/** Use case: a new expense category. Code and English name are unique. */
export async function createExpenseCategory(
  db: Queryable,
  actor: AuditActor,
  input: CreateExpenseCategoryRequest,
): Promise<ExpenseCategory> {
  try {
    return await withTransaction(db, async (tx) => {
      if (await categoryTaken(tx, 'code', input.code)) throw categoryTakenError('code');
      if (await categoryTaken(tx, 'nameEn', input.nameEn)) throw categoryTakenError('nameEn');
      const id = await insertCategory(tx, input, actor.userId);
      const category = (await findCategory(tx, id)) as ExpenseCategory;
      await recordAuditEvent(tx, { actor, action: 'expense_category.created', entityId: id, data: { category } });
      return category;
    });
  } catch (error) {
    const field = takenByConstraint(error);
    if (field) throw categoryTakenError(field);
    throw error;
  }
}

/** Use case: rename a category or switch it off; its code never changes and it is never deleted. */
export async function updateExpenseCategory(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateExpenseCategoryRequest,
): Promise<ExpenseCategory> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findCategory(tx, id);
      if (!before) throw new NotFoundError('No such expense category', { id });
      if (input.nameEn !== undefined && (await categoryTaken(tx, 'nameEn', input.nameEn, id))) {
        throw categoryTakenError('nameEn');
      }
      await updateCategory(tx, id, input, actor.userId);
      const after = (await findCategory(tx, id)) as ExpenseCategory;
      await recordAuditEvent(tx, { actor, action: 'expense_category.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    if (takenByConstraint(error)) throw categoryTakenError('nameEn');
    throw error;
  }
}

// Expenses

/** Use case: the branch's expenses in a period, filtered, with posted totals by category. */
export async function listExpenses(db: Queryable, branchId: string, query: ExpenseQuery): Promise<ExpenseListResponse> {
  const { expenses, total, byCategory } = await findExpenses(db, branchId, query);
  return {
    expenses,
    total,
    byCategory,
    totalAmount: Money.sum(byCategory.map((line) => Money.of(line.amount))).toFixed(2),
    totalVat: Money.sum(byCategory.map((line) => Money.of(line.vatAmount))).toFixed(2),
  };
}

async function readExpense(db: Queryable, branchId: string, id: string): Promise<Expense> {
  const expense = await findExpense(db, branchId, id);
  if (!expense) throw new NotFoundError('No such expense', { id });
  return { ...expense, attachments: await findAttachments(db, { type: 'expense', id }) };
}

/** Use case: one expense, to a reader or to the one who recorded it. */
export async function getExpense(db: Queryable, reader: ExpenseRecorder, branchId: string, id: string) {
  const expense = await readExpense(db, branchId, id);
  if (!maySeeExpense(reader, expense)) throw new NotFoundError('No such expense', { id });
  return expense;
}

/**
 * Use case: record an expense once. Every method but cash takes its reference once in the `paid:<method>` register
 * (#122), shared with supplier payments. Cash from the drawer leaves the recorder's open shift, which must hold it;
 * without finance.manage that is the only expense a user (expenses.record) may record, and only today. Sent again
 * with the same idempotency key, it returns the expense it made (`replayed`); another request with that key is
 * refused (#186).
 */
export async function recordExpense(
  db: Queryable,
  context: { limiter: AttemptLimiter; client: ApprovalClient },
  recorder: ExpenseRecorder & { actor: AuditActor },
  branchId: string,
  input: RecordExpenseRequest,
  now = new Date(),
): Promise<{ expense: Expense; replayed: boolean }> {
  const { actor } = recorder;
  const hash = requestHash(input);
  const references =
    input.reference === null
      ? []
      : [{ scope: paidScope(input.method), reference: input.reference, path: ['reference'] }];
  // An expense this key already made took its reference: it is returned below, not refused.
  const referenceApproval = (await findKeyedDocument(db, 'expense', input.idempotencyKey))
    ? null
    : await approveReferenceReuse(
        db,
        { ...context, requesterId: recorder.userId, branchId },
        references,
        input.referenceApproval,
      );
  const { id, replayed } = await withTransaction(db, async (tx) => {
    const earlier = await replayedDocument(tx, 'expense', input.idempotencyKey, hash, branchId);
    if (earlier) return { id: earlier, replayed: true };
    const branch = await branchOf(tx, branchId);
    const today = await postingDate(tx, branch, now);
    if (drawerOnlyRefusal(recorder, input, today)) {
      throw new AppError('FORBIDDEN', 'Only finance records an expense other than cash from your drawer today', {
        permission: 'finance.manage',
      });
    }
    const expenseDate = await dateOf(tx, branch.id, input, today);
    const category = await findCategory(tx, input.categoryId);
    if (!category) throw fieldError('No such expense category', 'categoryId');
    if (!category.isActive) throw fieldError('The category is switched off', 'categoryId');

    const amount = Money.of(input.amount);
    const shift = input.fromDrawer ? await drawerShiftFor(tx, { branchId, userId: recorder.userId, amount }) : null;
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'EXP', businessDate: today });
    const expenseId = await insertExpense(tx, {
      number,
      branchId,
      expenseDate,
      categoryId: category.id,
      payee: input.payee,
      description: input.description,
      amount: amount.toFixed(2),
      vatAmount: Money.of(input.vatAmount).toFixed(2),
      method: input.method,
      reference: input.reference,
      shiftId: shift?.id ?? null,
      userId: recorder.userId,
      idempotencyKey: input.idempotencyKey,
      requestHash: hash,
    });
    if (shift) {
      await recordShiftCash(tx, {
        shiftId: shift.id,
        kind: 'expense',
        amount,
        docType: 'EXP',
        docId: expenseId,
        userId: recorder.userId,
      });
    }
    await claimReferences(
      tx,
      references,
      { type: 'expense', id: expenseId, number },
      { approval: referenceApproval, requesterId: recorder.userId, branchId, ip: actor.ip },
    );
    await recordAuditEvent(tx, {
      actor,
      action: 'expense.recorded',
      entityId: expenseId,
      data: {
        number,
        expenseDate,
        categoryId: category.id,
        payee: input.payee,
        amount: amount.toFixed(2),
        vatAmount: Money.of(input.vatAmount).toFixed(2),
        method: input.method,
        reference: input.reference,
        shiftId: shift?.id ?? null,
      },
    });
    return { id: expenseId, replayed: false };
  });
  return { expense: await readExpense(db, branchId, id), replayed };
}

/** The day an expense is dated: today when left out; never later, never in a closed day; drawer cash today only. */
async function dateOf(db: Queryable, branchId: string, input: RecordExpenseRequest, today: string): Promise<string> {
  if (input.expenseDate === null) return today;
  if (input.expenseDate > today) throw fieldError('The date cannot be in the future', 'expenseDate');
  if (input.fromDrawer && input.expenseDate !== today) {
    throw fieldError('Cash from the drawer is paid today', 'expenseDate');
  }
  // A closed business day takes no more documents (#94).
  const closedThrough = await findClosedThrough(db, branchId);
  if (closedThrough !== null && input.expenseDate <= closedThrough) {
    throw fieldError(`The business day ${input.expenseDate} is closed: date it after ${closedThrough}`, 'expenseDate');
  }
  return input.expenseDate;
}

/**
 * Use case: void an expense, with a reason; it is never edited. Not in a closed business day. Drawer cash comes back
 * into its shift while that shift is open; a closed shift was counted without it. Its reference stays taken.
 */
export async function voidExpense(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  id: string,
  input: VoidExpenseRequest,
): Promise<Expense> {
  await withTransaction(db, async (tx) => {
    const expense = await findExpense(tx, branchId, id, true);
    if (!expense) throw new NotFoundError('No such expense', { id });
    const refusal = voidRefusal(expense, await findClosedThrough(tx, branchId));
    if (refusal === 'voided') {
      throw new AppError('EXPENSE_STATUS', `Expense ${expense.number} is voided already`, { status: expense.status });
    }
    if (refusal === 'day_closed') {
      throw new AppError('DAY_CLOSED', `The business day ${expense.expenseDate} is closed`, {
        date: expense.expenseDate,
      });
    }
    await markExpenseVoided(tx, id, { reason: input.reason, userId: actor.userId });
    const cashReturned = expense.shift
      ? await returnToDrawer(tx, {
          branchId,
          shiftId: expense.shift.id,
          userId: actor.userId,
          kind: 'expense_void',
          amount: Money.of(expense.amount),
          docType: 'EXV',
          docId: id,
        })
      : false;
    await recordAuditEvent(tx, {
      actor,
      action: 'expense.voided',
      entityId: id,
      data: { number: expense.number, amount: expense.amount, reason: input.reason, cashReturned },
    });
  });
  return readExpense(db, branchId, id);
}

/** Use case: keep a photo or scan of the receipt with an expense (ADR-0017); the same file twice is kept once. */
export async function addExpenseAttachment(
  db: Queryable,
  recorder: ExpenseRecorder & { actor: AuditActor },
  branchId: string,
  id: string,
  input: { fileName: string; mediaType: string | undefined; content: unknown },
): Promise<{ attachment: Attachment; created: boolean }> {
  const file = checkFile(input);
  return withTransaction(db, async (tx) => {
    const expense = await findExpense(tx, branchId, id, true);
    // Finance keeps receipts with any expense; a cashier with the one they recorded.
    if (!expense || !(recorder.managesFinance || expense.createdBy.id === recorder.userId)) {
      throw new NotFoundError('No such expense', { id });
    }
    const kept = await storeAttachment(tx, { type: 'expense', id }, file, recorder.userId);
    if (kept.created) {
      await recordAuditEvent(tx, {
        actor: recorder.actor,
        action: 'expense.attachment_added',
        entityId: id,
        data: {
          number: expense.number,
          attachmentId: kept.attachment.id,
          mediaType: file.mediaType,
          byteSize: file.content.length,
          sha256: file.sha256,
        },
      });
    }
    return kept;
  });
}

/** Use case: one attachment's file, to show or download. */
export async function getExpenseAttachment(
  db: Queryable,
  reader: ExpenseRecorder,
  branchId: string,
  id: string,
  attachmentId: string,
) {
  await getExpense(db, reader, branchId, id);
  const file = await findAttachmentContent(db, { type: 'expense', id }, attachmentId);
  if (!file) throw new NotFoundError('No such attachment', { id, attachmentId });
  return file;
}
