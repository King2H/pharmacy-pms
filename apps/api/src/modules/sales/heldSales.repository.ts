import { searchTokens, type Discount, type HeldSale, type HeldSaleQuery, type HoldSaleRequest } from '@pms/shared';
import { sql, type Expression, type SqlBool } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;
const text = (column: string) => sql<string | null>`${sql.ref(column)}::text`;

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

const discountColumns = (discount: Discount | undefined) => ({
  percent: discount && 'percent' in discount ? discount.percent : null,
  amount: discount && 'amount' in discount ? discount.amount : null,
});

const discountOf = (percent: string | null, amount: string | null): Discount | null =>
  percent !== null ? { percent } : amount !== null ? { amount } : null;

/**
 * Holds a sale at a branch: the header, its lines in counter order, and what the counter's search finds it by (the
 * note, who held it and the products).
 */
export async function insertHeldSale(
  db: Queryable,
  branchId: string,
  userId: string,
  input: HoldSaleRequest,
): Promise<string> {
  const sale = discountColumns(input.discount);
  const { id } = await db
    .insertInto('held_sale')
    .values({
      branch_id: branchId,
      note: input.note,
      held_by: userId,
      discount_percent: sale.percent,
      discount_amount: sale.amount,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('held_sale_line')
    .values(
      input.lines.map((line, index) => {
        const discount = discountColumns(line.discount);
        return {
          held_sale_id: id,
          line_no: index + 1,
          product_unit_id: line.unitId,
          quantity: line.quantity,
          line_discount_percent: discount.percent,
          line_discount_amount: discount.amount,
        };
      }),
    )
    .execute();
  await sql`
    UPDATE held_sale h
       SET search_text = pms_search_key(concat_ws(' ', h.note, u.full_name, (
             SELECT string_agg(p.brand_name || ' ' || p.internal_code, ' ')
               FROM held_sale_line l
               JOIN product_unit pu ON pu.id = l.product_unit_id
               JOIN product p ON p.id = pu.product_id
              WHERE l.held_sale_id = h.id)))
      FROM app_user u
     WHERE u.id = h.held_by AND h.id = ${id}`.execute(db);
  return id;
}

const staleSince = (days: number) => sql<boolean>`h.held_at < now() - make_interval(days => ${days})`;

function heldQuery(db: Queryable, branchId: string, staleAfterDays: number) {
  return db
    .selectFrom('held_sale as h')
    .innerJoin('app_user as u', 'u.id', 'h.held_by')
    .select([
      'h.id',
      'h.note',
      'u.id as userId',
      'u.full_name as userName',
      iso('h.held_at').as('heldAt'),
      staleSince(staleAfterDays).as('stale'),
      text('h.discount_percent').as('percent'),
      text('h.discount_amount').as('amount'),
    ])
    .where('h.branch_id', '=', branchId);
}

type HeldRow = Awaited<ReturnType<ReturnType<typeof heldQuery>['execute']>>[number];

/** The lines of these held sales, in counter order, with what they are of. */
async function heldLines(db: Queryable, ids: readonly string[]): Promise<Map<string, HeldSale['lines']>> {
  const byHeld = new Map<string, HeldSale['lines']>(ids.map((id) => [id, []]));
  if (ids.length === 0) return byHeld;
  const rows = await db
    .selectFrom('held_sale_line as l')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .select([
      'l.held_sale_id as heldSaleId',
      'l.line_no as lineNo',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'l.quantity',
      text('l.line_discount_percent').as('percent'),
      text('l.line_discount_amount').as('amount'),
    ])
    .where(sql<SqlBool>`l.held_sale_id = any(${[...ids]}::uuid[])`)
    .orderBy('l.held_sale_id')
    .orderBy('l.line_no')
    .execute();
  for (const row of rows) {
    byHeld.get(row.heldSaleId)?.push({
      lineNo: row.lineNo,
      product: { id: row.productId, internalCode: row.internalCode, brandName: row.brandName },
      unit: { id: row.unitId, nameEn: row.nameEn, nameAm: row.nameAm },
      quantity: row.quantity,
      discount: discountOf(row.percent, row.amount),
    });
  }
  return byHeld;
}

async function withLines(db: Queryable, rows: readonly HeldRow[]): Promise<HeldSale[]> {
  const lines = await heldLines(
    db,
    rows.map((row) => row.id),
  );
  return rows.map(({ userId, userName, percent, amount, ...row }) => ({
    ...row,
    heldBy: { id: userId, name: userName },
    discount: discountOf(percent, amount),
    lines: lines.get(row.id) ?? [],
  }));
}

export async function findHeldSale(
  db: Queryable,
  branchId: string,
  id: string,
  staleAfterDays: number,
): Promise<HeldSale | undefined> {
  const row = await heldQuery(db, branchId, staleAfterDays).where('h.id', '=', id).executeTakeFirst();
  return row ? (await withLines(db, [row]))[0] : undefined;
}

/** The branch's held sales, newest first; every word of the search must appear in the note, the holder or a product. */
export async function findHeldSales(
  db: Queryable,
  branchId: string,
  query: HeldSaleQuery,
  staleAfterDays: number,
): Promise<{ heldSales: HeldSale[]; total: number }> {
  const conditions: Expression<SqlBool>[] = (query.search ? searchTokens(query.search) : []).map(
    (token) => sql<SqlBool>`h.search_text LIKE ${containing(token)}`,
  );
  if (query.stale !== undefined) {
    conditions.push(query.stale ? staleSince(staleAfterDays) : sql<SqlBool>`NOT ${staleSince(staleAfterDays)}`);
  }
  const filtered = heldQuery(db, branchId, staleAfterDays).where((eb) => eb.and(conditions));
  const [rows, count] = await Promise.all([
    filtered
      .orderBy('h.held_at', 'desc')
      .orderBy('h.id', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    db
      .selectFrom('held_sale as h')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('h.branch_id', '=', branchId)
      .where((eb) => eb.and(conditions))
      .executeTakeFirstOrThrow(),
  ]);
  return { heldSales: await withLines(db, rows), total: count.n };
}

export async function countStaleHeldSales(db: Queryable, branchId: string, staleAfterDays: number): Promise<number> {
  const { n } = await db
    .selectFrom('held_sale as h')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('h.branch_id', '=', branchId)
    .where(staleSince(staleAfterDays))
    .executeTakeFirstOrThrow();
  return n;
}

/** Removes a held sale (its lines go with it); whether there was one to remove. */
export async function deleteHeldSale(db: Queryable, branchId: string, id: string): Promise<boolean> {
  const result = await db
    .deleteFrom('held_sale')
    .where('id', '=', id)
    .where('branch_id', '=', branchId)
    .executeTakeFirst();
  return result.numDeletedRows > 0n;
}

/** Removes the branch's stale held sales; the ones removed. */
export async function deleteStaleHeldSales(
  db: Queryable,
  branchId: string,
  staleAfterDays: number,
): Promise<{ id: string; note: string; heldAt: string }[]> {
  return db
    .deleteFrom('held_sale as h')
    .where('h.branch_id', '=', branchId)
    .where(staleSince(staleAfterDays))
    .returning(['h.id', 'h.note', iso('h.held_at').as('heldAt')])
    .execute();
}
