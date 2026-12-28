import {
  searchTokens,
  type CreateExpenseCategoryRequest,
  type ExpenseCategory,
  type ExpenseCategoryQuery,
  type ExpenseCategoryTotal,
  type ExpenseMethod,
  type ExpenseQuery,
  type ExpenseStatus,
  type ExpenseSummary,
  type UpdateExpenseCategoryRequest,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

// Categories

function categoryQuery(db: Queryable) {
  return db
    .selectFrom('expense_category')
    .select(['id', 'code', 'name_en as nameEn', 'name_am as nameAm', 'is_active as isActive']);
}

export async function findCategory(db: Queryable, id: string): Promise<ExpenseCategory | undefined> {
  return categoryQuery(db).where('id', '=', id).executeTakeFirst();
}

/** Categories by English name; every word of the search must appear in a name or the code. */
export async function findCategories(db: Queryable, query: ExpenseCategoryQuery): Promise<ExpenseCategory[]> {
  let filtered = categoryQuery(db);
  for (const token of query.search ? searchTokens(query.search) : []) {
    filtered = filtered.where(sql<boolean>`search_text LIKE ${containing(token)}`);
  }
  if (query.status !== 'all') filtered = filtered.where('is_active', '=', query.status === 'active');
  return filtered
    .orderBy(sql`lower(name_en)`)
    .limit(query.limit)
    .execute();
}

/** Whether another category has this code or English name (any letter case). */
export async function categoryTaken(
  db: Queryable,
  key: 'code' | 'nameEn',
  value: string,
  exceptId?: string,
): Promise<boolean> {
  const condition = key === 'code' ? sql<boolean>`code = ${value}` : sql<boolean>`lower(name_en) = lower(${value})`;
  let query = db.selectFrom('expense_category').select('id').where(condition);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

export async function insertCategory(
  db: Queryable,
  category: CreateExpenseCategoryRequest,
  userId: string | null,
): Promise<string> {
  const row = await db
    .insertInto('expense_category')
    .values({
      code: category.code,
      name_en: category.nameEn,
      name_am: category.nameAm,
      created_by: userId,
      updated_by: userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateCategory(
  db: Queryable,
  id: string,
  changes: UpdateExpenseCategoryRequest,
  userId: string | null,
): Promise<void> {
  await db
    .updateTable('expense_category')
    .set({
      ...(changes.nameEn !== undefined && { name_en: changes.nameEn }),
      ...(changes.nameAm !== undefined && { name_am: changes.nameAm }),
      ...(changes.isActive !== undefined && { is_active: changes.isActive }),
      updated_by: userId,
    })
    .where('id', '=', id)
    .execute();
}

// Expenses

const categoryRef = sql<ExpenseSummary['category']>`jsonb_build_object(
  'id', c.id, 'code', c.code, 'nameEn', c.name_en, 'nameAm', c.name_am)`;

function expenseQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('expense as e')
    .innerJoin('expense_category as c', 'c.id', 'e.category_id')
    .where('e.branch_id', '=', branchId)
    .select([
      'e.id',
      'e.number',
      sql<ExpenseStatus>`e.status`.as('status'),
      'e.expense_date as expenseDate',
      categoryRef.as('category'),
      'e.payee',
      sql<string>`e.amount::text`.as('amount'),
      sql<string>`e.vat_amount::text`.as('vatAmount'),
      sql<ExpenseMethod>`e.method`.as('method'),
      'e.reference',
      sql<boolean>`e.shift_id IS NOT NULL`.as('fromDrawer'),
      sql<string>`to_json(e.created_at)#>>'{}'`.as('createdAt'),
    ]);
}

/** The filters of the list, also applied to its totals. */
function filtered(db: Queryable, branchId: string, query: ExpenseQuery) {
  let base = expenseQuery(db, branchId);
  if (query.from) base = base.where('e.expense_date', '>=', query.from);
  if (query.to) base = base.where('e.expense_date', '<=', query.to);
  if (query.categoryId) base = base.where('e.category_id', '=', query.categoryId);
  for (const token of query.payee ? searchTokens(query.payee) : []) {
    base = base.where(sql<boolean>`e.search_text LIKE ${containing(token)}`);
  }
  return base;
}

export async function findExpenses(
  db: Queryable,
  branchId: string,
  query: ExpenseQuery,
): Promise<{ expenses: ExpenseSummary[]; total: number; byCategory: ExpenseCategoryTotal[] }> {
  const matching = filtered(db, branchId, query);
  const listed = query.status === 'all' ? matching : matching.where('e.status', '=', query.status);
  const [expenses, count, byCategory] = await Promise.all([
    listed
      .orderBy('e.expense_date', 'desc')
      .orderBy('e.number', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    listed
      .clearSelect()
      .select(sql<string>`count(*)`.as('total'))
      .executeTakeFirstOrThrow(),
    matching
      .clearSelect()
      .where('e.status', '=', 'posted')
      .select([
        categoryRef.as('category'),
        sql<number>`count(*)::int`.as('count'),
        sql<string>`sum(e.amount)::text`.as('amount'),
        sql<string>`sum(e.vat_amount)::text`.as('vatAmount'),
      ])
      .groupBy(['c.id', 'c.code', 'c.name_en', 'c.name_am'])
      .orderBy(sql`sum(e.amount)`, 'desc')
      .orderBy('c.name_en')
      .execute(),
  ]);
  return { expenses, total: Number(count.total), byCategory };
}

export interface ExpenseRow extends ExpenseSummary {
  description: string | null;
  shift: { id: string; number: string } | null;
  createdBy: { id: string; name: string };
  voidReason: string | null;
  voidedBy: { id: string; name: string } | null;
  voidedAt: string | null;
}

export async function findExpense(
  db: Queryable,
  branchId: string,
  id: string,
  lock = false,
): Promise<ExpenseRow | undefined> {
  let query = expenseQuery(db, branchId)
    .innerJoin('app_user as creator', 'creator.id', 'e.created_by')
    .leftJoin('app_user as voider', 'voider.id', 'e.voided_by')
    .leftJoin('shift as s', 's.id', 'e.shift_id')
    .select([
      'e.description',
      sql<ExpenseRow['shift']>`CASE WHEN s.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', s.id, 'number', s.number) END`.as('shift'),
      sql<ExpenseRow['createdBy']>`jsonb_build_object('id', creator.id, 'name', creator.full_name)`.as('createdBy'),
      'e.void_reason as voidReason',
      sql<ExpenseRow['voidedBy']>`CASE WHEN voider.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', voider.id, 'name', voider.full_name) END`.as('voidedBy'),
      sql<string | null>`to_json(e.voided_at)#>>'{}'`.as('voidedAt'),
    ])
    .where('e.id', '=', id);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF e`);
  return query.executeTakeFirst();
}

export async function insertExpense(
  db: Queryable,
  row: {
    number: string;
    branchId: string;
    expenseDate: string;
    categoryId: string;
    payee: string;
    description: string | null;
    amount: string;
    vatAmount: string;
    method: ExpenseMethod;
    reference: string | null;
    shiftId: string | null;
    userId: string;
    idempotencyKey: string;
    requestHash: string;
  },
): Promise<string> {
  const { id } = await db
    .insertInto('expense')
    .values({
      number: row.number,
      branch_id: row.branchId,
      expense_date: row.expenseDate,
      category_id: row.categoryId,
      payee: row.payee,
      description: row.description,
      amount: row.amount,
      vat_amount: row.vatAmount,
      method: row.method,
      reference: row.reference,
      shift_id: row.shiftId,
      created_by: row.userId,
      idempotency_key: row.idempotencyKey,
      request_hash: row.requestHash,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export async function markExpenseVoided(
  db: Queryable,
  id: string,
  voided: { reason: string; userId: string },
): Promise<void> {
  await db
    .updateTable('expense')
    .set({ status: 'voided', void_reason: voided.reason, voided_by: voided.userId, voided_at: sql`now()` })
    .where('id', '=', id)
    .execute();
}
