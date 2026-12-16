import {
  searchTokens,
  type CashDrawer,
  type CashMovement,
  type CashMovementKind,
  type DenominationCount,
  type ShiftQuery,
  type ShiftSummary,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

// ---- Cash drawers ----

function drawerQuery(db: Queryable, branchId: string) {
  return db.selectFrom('cash_drawer').select(['id', 'name', 'is_active as isActive']).where('branch_id', '=', branchId);
}

/** The branch's drawers, by name. */
export async function findDrawers(db: Queryable, branchId: string): Promise<CashDrawer[]> {
  return drawerQuery(db, branchId)
    .orderBy(sql`lower(name)`)
    .execute();
}

export async function findDrawer(db: Queryable, branchId: string, id: string): Promise<CashDrawer | undefined> {
  return drawerQuery(db, branchId).where('id', '=', id).executeTakeFirst();
}

/** Whether another drawer of the branch has this name, in any letter case. */
export async function drawerNameTaken(
  db: Queryable,
  branchId: string,
  name: string,
  exceptId?: string,
): Promise<boolean> {
  let query = drawerQuery(db, branchId).where(sql<boolean>`lower(name) = lower(${name})`);
  if (exceptId) query = query.where('id', '<>', exceptId);
  return (await query.executeTakeFirst()) !== undefined;
}

export async function insertDrawer(
  db: Queryable,
  row: { branchId: string; name: string; userId: string },
): Promise<string> {
  const { id } = await db
    .insertInto('cash_drawer')
    .values({ branch_id: row.branchId, name: row.name, created_by: row.userId, updated_by: row.userId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export async function updateDrawer(
  db: Queryable,
  id: string,
  change: { name?: string; isActive?: boolean },
  userId: string,
): Promise<void> {
  await db
    .updateTable('cash_drawer')
    .set({
      ...(change.name !== undefined ? { name: change.name } : {}),
      ...(change.isActive !== undefined ? { is_active: change.isActive } : {}),
      updated_by: userId,
    })
    .where('id', '=', id)
    .execute();
}

// ---- Shifts ----

/** `%`, `_` and `\\` typed in a search are matched as themselves. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;
const amount = (column: string) => sql<string>`${sql.ref(column)}::text`;

function shiftQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('shift as s')
    .innerJoin('cash_drawer as d', 'd.id', 's.cash_drawer_id')
    .innerJoin('app_user as u', 'u.id', 's.user_id')
    .leftJoin('app_user as c', 'c.id', 's.closed_by')
    .where('s.branch_id', '=', branchId)
    .select([
      's.id',
      's.number',
      'd.id as drawerId',
      'd.name as drawerName',
      'u.id as userId',
      'u.full_name as userName',
      sql<string>`s.business_date::text`.as('businessDate'),
      's.status',
      amount('s.opening_float').as('openingFloat'),
      iso('s.opened_at').as('openedAt'),
      iso('s.closed_at').as('closedAt'),
      amount('s.counted_cash').as('countedCash'),
      amount('s.expected_cash').as('expectedCash'),
      amount('s.variance').as('variance'),
      'c.id as closedById',
      'c.full_name as closedByName',
      's.denominations',
      's.variance_note as varianceNote',
    ]);
}

type ShiftJoined = Awaited<ReturnType<ReturnType<typeof shiftQuery>['executeTakeFirstOrThrow']>>;

/** A shift as stored: its summary, and what its close recorded. */
export interface ShiftRow extends ShiftSummary {
  expectedCash: string | null;
  closedBy: { id: string; name: string } | null;
  denominations: DenominationCount | null;
  varianceNote: string | null;
}

function toRow(row: ShiftJoined): ShiftRow {
  return {
    id: row.id,
    number: row.number,
    drawer: { id: row.drawerId, name: row.drawerName },
    user: { id: row.userId, name: row.userName },
    businessDate: row.businessDate,
    status: row.status as ShiftRow['status'],
    openingFloat: row.openingFloat,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    countedCash: row.countedCash,
    variance: row.variance,
    expectedCash: row.expectedCash,
    closedBy: row.closedById ? { id: row.closedById, name: row.closedByName as string } : null,
    denominations: row.denominations as DenominationCount | null,
    varianceNote: row.varianceNote,
  };
}

function summary(row: ShiftRow): ShiftSummary {
  return {
    id: row.id,
    number: row.number,
    drawer: row.drawer,
    user: row.user,
    businessDate: row.businessDate,
    status: row.status,
    openingFloat: row.openingFloat,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    countedCash: row.countedCash,
    variance: row.variance,
  };
}

/** One shift of the branch. */
export async function findShift(db: Queryable, branchId: string, id: string): Promise<ShiftRow | undefined> {
  const row = await shiftQuery(db, branchId).where('s.id', '=', id).executeTakeFirst();
  return row && toRow(row);
}

/**
 * Locks a shift until the transaction ends, so a close and a pay-out of the same shift take turns: the expected
 * cash a close records then includes every movement, and nothing moves into a closed shift.
 */
export async function lockShift(db: Queryable, id: string): Promise<void> {
  await db.selectFrom('shift').select('id').where('id', '=', id).forUpdate().execute();
}

/** The user's open shift at the branch, if any. */
export async function findOpenShiftOf(db: Queryable, branchId: string, userId: string): Promise<ShiftRow | undefined> {
  const row = await shiftQuery(db, branchId)
    .where('s.user_id', '=', userId)
    .where('s.status', '=', 'open')
    .executeTakeFirst();
  return row && toRow(row);
}

/** The open shift on a drawer, if any: its number. */
export async function findOpenShiftOnDrawer(db: Queryable, drawerId: string): Promise<string | undefined> {
  const row = await db
    .selectFrom('shift')
    .select('number')
    .where('cash_drawer_id', '=', drawerId)
    .where('status', '=', 'open')
    .executeTakeFirst();
  return row?.number;
}

/** The open shift of a user at any branch, if any: its number. */
export async function findOpenShiftOfUser(db: Queryable, userId: string): Promise<string | undefined> {
  const row = await db
    .selectFrom('shift')
    .select('number')
    .where('user_id', '=', userId)
    .where('status', '=', 'open')
    .executeTakeFirst();
  return row?.number;
}

/** The branch's shifts, newest first; only `userId`'s when given. */
export async function findShifts(
  db: Queryable,
  branchId: string,
  query: ShiftQuery,
  userId: string | null,
): Promise<{ shifts: ShiftSummary[]; total: number }> {
  let filtered = shiftQuery(db, branchId);
  if (userId) filtered = filtered.where('s.user_id', '=', userId);
  for (const token of query.search ? searchTokens(query.search) : []) {
    filtered = filtered.where(sql<boolean>`pms_search_key(s.number || ' ' || u.full_name) LIKE ${containing(token)}`);
  }
  if (query.status !== 'all') filtered = filtered.where('s.status', '=', query.status);
  if (query.from) filtered = filtered.where('s.business_date', '>=', query.from);
  if (query.to) filtered = filtered.where('s.business_date', '<=', query.to);
  const [rows, count] = await Promise.all([
    filtered
      .orderBy('s.business_date', 'desc')
      .orderBy('s.opened_at', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { shifts: rows.map((row) => summary(toRow(row))), total: Number(count.total) };
}

export async function insertShift(
  db: Queryable,
  row: {
    number: string;
    branchId: string;
    drawerId: string;
    userId: string;
    businessDate: string;
    openingFloat: string;
  },
): Promise<string> {
  const { id } = await db
    .insertInto('shift')
    .values({
      number: row.number,
      branch_id: row.branchId,
      cash_drawer_id: row.drawerId,
      user_id: row.userId,
      business_date: row.businessDate,
      opening_float: row.openingFloat,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export async function closeShiftRow(
  db: Queryable,
  id: string,
  close: {
    closedBy: string;
    denominations: DenominationCount;
    countedCash: string;
    expectedCash: string;
    variance: string;
    varianceNote: string | null;
  },
): Promise<void> {
  await db
    .updateTable('shift')
    .set({
      status: 'closed',
      closed_at: sql`now()`,
      closed_by: close.closedBy,
      denominations: JSON.stringify(close.denominations),
      counted_cash: close.countedCash,
      expected_cash: close.expectedCash,
      variance: close.variance,
      variance_note: close.varianceNote,
    })
    .where('id', '=', id)
    .execute();
}

// ---- Cash movements ----

export async function findMovements(db: Queryable, shiftId: string): Promise<CashMovement[]> {
  const rows = await db
    .selectFrom('cash_movement as m')
    .innerJoin('app_user as u', 'u.id', 'm.created_by')
    .select([
      'm.id',
      'm.kind',
      amount('m.amount').as('amount'),
      'm.reason',
      'u.id as userId',
      'u.full_name as userName',
      iso('m.created_at').as('createdAt'),
    ])
    .where('m.shift_id', '=', shiftId)
    .where('m.kind', 'in', ['pay_in', 'pay_out'])
    .orderBy('m.created_at')
    .orderBy('m.id')
    .execute();
  // A pay-in or pay-out always has its reason (cash_movement_source).
  return rows.map(({ userId, userName, kind, reason, ...row }) => ({
    ...row,
    kind: kind as CashMovementKind,
    reason: reason as string,
    createdBy: { id: userId, name: userName },
  }));
}

/** The cash moved through the shift's drawer, by kind, summed from its movements. */
export interface MovementTotals {
  payIns: string;
  payOuts: string;
  cashSales: string;
  cashRefunds: string;
  cashExpenses: string;
  cashReceived: string;
}

/** The kinds of drawer cash a document moves (the rest are pay-ins and pay-outs with a reason). */
export type DocumentCashKind =
  'sale' | 'refund' | 'expense' | 'expense_void' | 'customer_payment' | 'customer_payment_void';

export async function sumMovements(db: Queryable, shiftId: string): Promise<MovementTotals> {
  const total = (kind: string) => sql<string>`coalesce(sum(amount) FILTER (WHERE kind = ${kind}), 0)::text`;
  // A document's cash, less what its void moved back while the shift was open.
  const net = (kind: string, back: string) =>
    sql<string>`(coalesce(sum(amount) FILTER (WHERE kind = ${kind}), 0) - coalesce(sum(amount) FILTER (WHERE kind = ${back}), 0))::text`;
  const row = await db
    .selectFrom('cash_movement')
    .select([
      total('pay_in').as('payIns'),
      total('pay_out').as('payOuts'),
      total('sale').as('cashSales'),
      total('refund').as('cashRefunds'),
      net('expense', 'expense_void').as('cashExpenses'),
      net('customer_payment', 'customer_payment_void').as('cashReceived'),
    ])
    .where('shift_id', '=', shiftId)
    .executeTakeFirstOrThrow();
  return row;
}

export async function insertMovement(
  db: Queryable,
  row: { shiftId: string; kind: CashMovementKind; amount: string; reason: string; userId: string },
): Promise<string> {
  const { id } = await db
    .insertInto('cash_movement')
    .values({ shift_id: row.shiftId, kind: row.kind, amount: row.amount, reason: row.reason, created_by: row.userId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Cash a document (a sale, a refund, an expense, a customer payment or a void) took into or paid out of the drawer. */
export async function insertDocumentCash(
  db: Queryable,
  row: { shiftId: string; kind: DocumentCashKind; amount: string; docType: string; docId: string; userId: string },
): Promise<void> {
  await db
    .insertInto('cash_movement')
    .values({
      shift_id: row.shiftId,
      kind: row.kind,
      amount: row.amount,
      doc_type: row.docType,
      doc_id: row.docId,
      created_by: row.userId,
    })
    .execute();
}
