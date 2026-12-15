import type {
  StockCountLine,
  StockCountLineQuery,
  StockCountQuery,
  StockCountStatus,
  StockCountSummary,
} from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export interface CountScope {
  locationId: string | null;
  categoryId: string | null;
  productIds: readonly string[];
}

/**
 * Makes changes to which lots a branch's unfinished counts cover wait for each other until commit, so two counts
 * cannot both take the same lot at the same time.
 */
export async function lockBranchCounts(db: Queryable, branchId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.count'), hashtext(${branchId}))`.execute(db);
}

export async function insertCount(
  db: Queryable,
  count: CountScope & { number: string; branchId: string; note: string | null; userId: string },
): Promise<string> {
  const row = await db
    .insertInto('stock_count')
    .values({
      number: count.number,
      branch_id: count.branchId,
      location_id: count.locationId,
      category_id: count.categoryId,
      note: count.note,
      created_by: count.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (count.productIds.length > 0) {
    await db
      .insertInto('stock_count_product')
      .values(count.productIds.map((productId) => ({ stock_count_id: row.id, product_id: productId })))
      .execute();
  }
  return row.id;
}

/** Which of these products exist. */
export async function findExistingProducts(db: Queryable, productIds: readonly string[]): Promise<Set<string>> {
  if (productIds.length === 0) return new Set();
  const rows = await db.selectFrom('product').select('id').where('id', 'in', productIds).execute();
  return new Set(rows.map((row) => row.id));
}

export async function categoryExists(db: Queryable, categoryId: string): Promise<boolean> {
  return (
    (await db.selectFrom('product_category').select('id').where('id', '=', categoryId).executeTakeFirst()) !== undefined
  );
}

/** The count's scope as a condition on `loc` (location), `p` (product), for lots of the branch. */
function inScope(countId: string): RawBuilder<boolean> {
  return sql<boolean>`loc.is_active
    AND (c.location_id IS NULL OR loc.id = c.location_id)
    AND (c.category_id IS NULL OR p.category_id = c.category_id)
    AND (NOT EXISTS (SELECT 1 FROM stock_count_product sp WHERE sp.stock_count_id = c.id)
      OR EXISTS (SELECT 1 FROM stock_count_product sp WHERE sp.stock_count_id = c.id AND sp.product_id = p.id))
    AND c.id = ${countId}`;
}

/** Lists, as the count's lines, every lot the branch holds in its scope now. Returns how many. */
export async function insertScopeLines(db: Queryable, countId: string): Promise<number> {
  const result = await sql`
    INSERT INTO stock_count_line (stock_count_id, lot_id, location_id)
    SELECT c.id, sb.lot_id, sb.location_id
    FROM stock_count c
    JOIN stock_balance sb ON sb.branch_id = c.branch_id AND sb.qty_on_hand > 0
    JOIN location loc ON loc.id = sb.location_id
    JOIN lot l ON l.id = sb.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    WHERE ${inScope(countId)}`.execute(db);
  return Number(result.numAffectedRows ?? 0);
}

/** Of these lots at these locations, those in the count's scope (the branch's own), with their product. */
export async function findLotsInScope(
  db: Queryable,
  countId: string,
  pairs: readonly { lotId: string; locationId: string }[],
): Promise<Map<string, { productId: string }>> {
  if (pairs.length === 0) return new Map();
  const rows = await sql<{ lotId: string; locationId: string; productId: string }>`
    SELECT l.id AS "lotId", loc.id AS "locationId", p.id AS "productId"
    FROM unnest(${pairs.map((pair) => pair.lotId)}::uuid[], ${pairs.map((pair) => pair.locationId)}::uuid[])
      AS k(lot_id, location_id)
    JOIN stock_count c ON true
    JOIN lot l ON l.id = k.lot_id AND l.branch_id = c.branch_id
    JOIN location loc ON loc.id = k.location_id AND loc.branch_id = c.branch_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    WHERE ${inScope(countId)}`.execute(db);
  return new Map(rows.rows.map((row) => [`${row.lotId}|${row.locationId}`, { productId: row.productId }]));
}

/** Another unfinished count of the branch that covers a lot at a location this one covers, if any. */
export async function findOverlappingCount(db: Queryable, countId: string): Promise<string | undefined> {
  const row = await sql<{ number: string }>`
    SELECT other.number
    FROM stock_count_line mine
    JOIN stock_count_line theirs ON theirs.lot_id = mine.lot_id AND theirs.location_id = mine.location_id
      AND theirs.stock_count_id <> mine.stock_count_id
    JOIN stock_count other ON other.id = theirs.stock_count_id AND other.status IN ('open', 'submitted')
    WHERE mine.stock_count_id = ${countId}
    LIMIT 1`.execute(db);
  return row.rows[0]?.number;
}

/** Records counts in base units: a lot not listed yet is added; one counted before is counted again. */
export async function upsertCountedLines(
  db: Queryable,
  countId: string,
  lines: readonly { lotId: string; locationId: string; countedQty: number }[],
  userId: string,
): Promise<void> {
  await sql`
    INSERT INTO stock_count_line (stock_count_id, lot_id, location_id, counted_qty, counted_by, counted_at)
    SELECT ${countId}, k.lot_id, k.location_id, k.qty, ${userId}, now()
    FROM unnest(${lines.map((l) => l.lotId)}::uuid[], ${lines.map((l) => l.locationId)}::uuid[],
      ${lines.map((l) => l.countedQty)}::int[]) AS k(lot_id, location_id, qty)
    ON CONFLICT (stock_count_id, lot_id, location_id) DO UPDATE
      SET counted_qty = EXCLUDED.counted_qty, counted_by = EXCLUDED.counted_by, counted_at = EXCLUDED.counted_at`.execute(
    db,
  );
}

export interface CountHeader {
  id: string;
  number: string;
  status: StockCountStatus;
  location: StockCountSummary['location'];
  category: StockCountSummary['category'];
  products: number;
  lines: number;
  counted: number;
  note: string | null;
  createdById: string;
  createdBy: string | null;
  createdAt: string;
  submittedBy: string | null;
  submittedAt: string | null;
  reopenReason: string | null;
  postedBy: string | null;
  postedAt: string | null;
  postedDate: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  controlledLines: number;
  controlledSignedOffBy: string | null;
  controlledSignedOffById: string | null;
  controlledSignedOffAt: string | null;
  controlledSignOffNote: string | null;
}

const header = sql<CountHeader>`
  c.id, c.number, c.status,
  CASE WHEN loc.id IS NULL THEN NULL ELSE jsonb_build_object('id', loc.id, 'nameEn', loc.name_en,
    'nameAm', loc.name_am, 'kind', loc.kind) END AS location,
  CASE WHEN cat.id IS NULL THEN NULL ELSE jsonb_build_object('id', cat.id, 'nameEn', cat.name_en,
    'nameAm', cat.name_am) END AS category,
  (SELECT count(*)::int FROM stock_count_product sp WHERE sp.stock_count_id = c.id) AS products,
  (SELECT count(*)::int FROM stock_count_line cl WHERE cl.stock_count_id = c.id) AS lines,
  (SELECT count(*)::int FROM stock_count_line cl WHERE cl.stock_count_id = c.id AND cl.counted_qty IS NOT NULL)
    AS counted,
  c.note, c.created_by AS "createdById", creator.full_name AS "createdBy",
  to_json(c.created_at)#>>'{}' AS "createdAt",
  submitter.full_name AS "submittedBy", to_json(c.submitted_at)#>>'{}' AS "submittedAt",
  c.reopen_reason AS "reopenReason",
  poster.full_name AS "postedBy", to_json(c.posted_at)#>>'{}' AS "postedAt", c.posted_date::text AS "postedDate",
  canceller.full_name AS "cancelledBy", to_json(c.cancelled_at)#>>'{}' AS "cancelledAt",
  c.cancel_reason AS "cancelReason",
  (SELECT count(*)::int FROM stock_count_line cl JOIN lot l ON l.id = cl.lot_id JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id WHERE cl.stock_count_id = c.id AND p.product_class = 'controlled')
    AS "controlledLines",
  signer.full_name AS "controlledSignedOffBy", c.controlled_signed_off_by AS "controlledSignedOffById",
  to_json(c.controlled_signed_off_at)#>>'{}' AS "controlledSignedOffAt",
  c.controlled_sign_off_note AS "controlledSignOffNote"`;

const headerJoins = sql`
  LEFT JOIN location loc ON loc.id = c.location_id
  LEFT JOIN product_category cat ON cat.id = c.category_id
  LEFT JOIN app_user creator ON creator.id = c.created_by
  LEFT JOIN app_user submitter ON submitter.id = c.submitted_by
  LEFT JOIN app_user poster ON poster.id = c.posted_by
  LEFT JOIN app_user canceller ON canceller.id = c.cancelled_by
  LEFT JOIN app_user signer ON signer.id = c.controlled_signed_off_by`;

/** The count, only if it belongs to the branch. `lock`: for the transaction that changes it. */
export async function findCountHeader(
  db: Queryable,
  branchId: string,
  countId: string,
  lock = false,
): Promise<CountHeader | undefined> {
  if (lock) await sql`SELECT 1 FROM stock_count WHERE id = ${countId} FOR UPDATE`.execute(db);
  const rows = await sql<CountHeader>`SELECT ${header} FROM stock_count c ${headerJoins}
    WHERE c.id = ${countId} AND c.branch_id = ${branchId}`.execute(db);
  return rows.rows[0];
}

export async function findChosenProducts(
  db: Queryable,
  countId: string,
): Promise<{ id: string; internalCode: string; brandName: string }[]> {
  return db
    .selectFrom('stock_count_product as sp')
    .innerJoin('product as p', 'p.id', 'sp.product_id')
    .select(['p.id', 'p.internal_code as internalCode', 'p.brand_name as brandName'])
    .where('sp.stock_count_id', '=', countId)
    .orderBy('p.brand_name')
    .execute();
}

/** Who counted the count's lines (their last counts), by id and name. */
export async function findCounters(db: Queryable, countId: string): Promise<{ id: string; name: string }[]> {
  return db
    .selectFrom('stock_count_line as cl')
    .innerJoin('app_user as u', 'u.id', 'cl.counted_by')
    .select(['u.id', 'u.full_name as name'])
    .distinct()
    .where('cl.stock_count_id', '=', countId)
    .orderBy('u.full_name')
    .execute();
}

export async function findCounts(
  db: Queryable,
  branchId: string,
  query: StockCountQuery,
): Promise<{ counts: CountHeader[]; total: number }> {
  const status = query.status === 'all' ? sql`true` : sql`c.status = ${query.status}`;
  const [rows, count] = await Promise.all([
    sql<CountHeader>`SELECT ${header} FROM stock_count c ${headerJoins}
      WHERE c.branch_id = ${branchId} AND ${status}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`.execute(db),
    sql<{ total: number }>`SELECT count(*)::int AS total FROM stock_count c
      WHERE c.branch_id = ${branchId} AND ${status}`.execute(db),
  ]);
  return { counts: rows.rows, total: count.rows[0]?.total ?? 0 };
}

/**
 * Each line with what the ledger held when it was counted: once posted, as stored; before, today's balance less
 * the movements since it was counted (counting does not stop selling). Null while not counted.
 */
const lineFacts = sql`
  SELECT cl.*, coalesce(sb.qty_on_hand, 0) AS balance,
    CASE
      WHEN cl.expected_qty IS NOT NULL THEN cl.expected_qty
      WHEN cl.counted_at IS NULL THEN NULL
      ELSE coalesce(sb.qty_on_hand, 0) - coalesce((SELECT sum(m.qty_delta) FROM stock_movement m
        WHERE m.lot_id = cl.lot_id AND m.location_id = cl.location_id AND m.created_at > cl.counted_at), 0)::int
    END AS expected
  FROM stock_count_line cl
  LEFT JOIN stock_balance sb ON sb.lot_id = cl.lot_id AND sb.location_id = cl.location_id`;

export type CountLineRow = Omit<StockCountLine, 'unitCost'> & { unitCost: string };

/** A page of the count's lines, product by product, first to expire first. */
export async function findCountLines(
  db: Queryable,
  countId: string,
  query: StockCountLineQuery,
): Promise<{ lines: CountLineRow[]; total: number }> {
  const like = query.search ? `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = sql`f.stock_count_id = ${countId}
    ${like ? sql`AND (p.brand_name ILIKE ${like} OR p.internal_code ILIKE ${like} OR b.batch_no ILIKE ${like})` : sql``}
    ${query.productId ? sql`AND p.id = ${query.productId}` : sql``}
    ${query.locationId ? sql`AND f.location_id = ${query.locationId}` : sql``}
    ${query.controlled === true ? sql`AND p.product_class = 'controlled'` : sql``}
    ${query.controlled === false ? sql`AND p.product_class <> 'controlled'` : sql``}
    ${query.show === 'uncounted' ? sql`AND f.counted_qty IS NULL` : sql``}
    ${query.show === 'counted' ? sql`AND f.counted_qty IS NOT NULL` : sql``}
    ${query.show === 'variance' ? sql`AND f.counted_qty IS DISTINCT FROM f.expected` : sql``}`;
  const from = sql`FROM (${lineFacts}) f
    JOIN lot l ON l.id = f.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN location loc ON loc.id = f.location_id
    LEFT JOIN app_user counter ON counter.id = f.counted_by`;
  const [rows, count] = await Promise.all([
    sql<CountLineRow>`
      SELECT f.id,
        jsonb_build_object('id', l.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
          'expiryPrecision', b.expiry_precision, 'batchStatus', b.status) AS lot,
        jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
        jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
        f.counted_qty AS "countedQty", counter.full_name AS "countedBy",
        to_json(f.counted_at)#>>'{}' AS "countedAt",
        f.expected AS "expectedQty", (f.counted_qty - f.expected) AS variance,
        coalesce(f.unit_cost, l.unit_cost)::text AS "unitCost",
        ((f.counted_qty - f.expected) * coalesce(f.unit_cost, l.unit_cost))::text AS "varianceValue"
      ${from}
      WHERE ${where}
      ORDER BY p.brand_name, p.id, b.expiry_date, b.batch_no, loc.name_en, f.id
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`.execute(db),
    sql<{ total: number }>`SELECT count(*)::int AS total ${from} WHERE ${where}`.execute(db),
  ]);
  return { lines: rows.rows, total: count.rows[0]?.total ?? 0 };
}

export interface CountTotals {
  variances: number;
  unitsIn: number;
  unitsOut: number;
  valueIn: string;
  valueOut: string;
}

/** The count's variances, in and out, in base units and at lot cost. */
export async function findCountTotals(db: Queryable, countId: string): Promise<CountTotals> {
  const rows = await sql<CountTotals>`
    SELECT count(*) FILTER (WHERE v.variance <> 0)::int AS variances,
      coalesce(sum(v.variance) FILTER (WHERE v.variance > 0), 0)::int AS "unitsIn",
      coalesce(-sum(v.variance) FILTER (WHERE v.variance < 0), 0)::int AS "unitsOut",
      coalesce(sum(v.variance * v.cost) FILTER (WHERE v.variance > 0), 0)::numeric(18, 4)::text AS "valueIn",
      coalesce(-sum(v.variance * v.cost) FILTER (WHERE v.variance < 0), 0)::numeric(18, 4)::text AS "valueOut"
    FROM (SELECT f.counted_qty - f.expected AS variance, coalesce(f.unit_cost, l.unit_cost) AS cost
      FROM (${lineFacts}) f JOIN lot l ON l.id = f.lot_id
      WHERE f.stock_count_id = ${countId} AND f.counted_qty IS NOT NULL) v`.execute(db);
  return rows.rows[0] as CountTotals;
}

/** Lines of controlled medicines whose count differs from what the ledger held when they were counted. */
export async function findControlledVariances(db: Queryable, countId: string): Promise<number> {
  const rows = await sql<{ variances: number }>`
    SELECT count(*)::int AS variances
    FROM (${lineFacts}) f
    JOIN lot l ON l.id = f.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    WHERE f.stock_count_id = ${countId} AND p.product_class = 'controlled'
      AND f.counted_qty IS DISTINCT FROM f.expected`.execute(db);
  return rows.rows[0]?.variances ?? 0;
}

export async function markControlledSignedOff(
  db: Queryable,
  countId: string,
  signOff: { userId: string; note: string | null },
): Promise<void> {
  await db
    .updateTable('stock_count')
    .set({
      controlled_signed_off_by: signOff.userId,
      controlled_signed_off_at: sql`now()`,
      controlled_sign_off_note: signOff.note,
    })
    .where('id', '=', countId)
    .execute();
}

export interface PostingLine {
  id: string;
  lotId: string;
  locationId: string;
  counted: number | null;
  expected: number | null;
  balance: number;
  unitCost: string;
}

/** Every line, with what posting needs: the count, the ledger then and now, the lot's cost. */
export async function findPostingLines(db: Queryable, countId: string): Promise<PostingLine[]> {
  const rows = await sql<PostingLine>`
    SELECT f.id, f.lot_id AS "lotId", f.location_id AS "locationId", f.counted_qty AS counted, f.expected,
      f.balance, l.unit_cost::text AS "unitCost"
    FROM (${lineFacts}) f JOIN lot l ON l.id = f.lot_id
    WHERE f.stock_count_id = ${countId}
    ORDER BY f.id`.execute(db);
  return rows.rows;
}

/** Fixes each line's expected quantity and cost as posted. */
export async function setPostedLines(
  db: Queryable,
  lines: readonly { id: string; expected: number; unitCost: string }[],
): Promise<void> {
  if (lines.length === 0) return;
  await sql`
    UPDATE stock_count_line cl SET expected_qty = k.expected, unit_cost = k.cost
    FROM unnest(${lines.map((l) => l.id)}::uuid[], ${lines.map((l) => l.expected)}::int[],
      ${lines.map((l) => l.unitCost)}::numeric[]) AS k(id, expected, cost)
    WHERE cl.id = k.id`.execute(db);
}

export async function markCountSubmitted(db: Queryable, countId: string, userId: string): Promise<void> {
  await db
    .updateTable('stock_count')
    .set({ status: 'submitted', submitted_by: userId, submitted_at: sql`now()` })
    .where('id', '=', countId)
    .execute();
}

export async function markCountReopened(db: Queryable, countId: string, reason: string): Promise<void> {
  await db
    .updateTable('stock_count')
    .set({
      status: 'open',
      reopen_reason: reason,
      submitted_by: null,
      submitted_at: null,
      // A recount is signed off again.
      controlled_signed_off_by: null,
      controlled_signed_off_at: null,
      controlled_sign_off_note: null,
    })
    .where('id', '=', countId)
    .execute();
}

export async function markCountPosted(
  db: Queryable,
  countId: string,
  posting: { userId: string; businessDate: string },
): Promise<void> {
  await db
    .updateTable('stock_count')
    .set({ status: 'posted', posted_by: posting.userId, posted_at: sql`now()`, posted_date: posting.businessDate })
    .where('id', '=', countId)
    .execute();
}

export async function markCountCancelled(
  db: Queryable,
  countId: string,
  cancel: { userId: string; reason: string },
): Promise<void> {
  await db
    .updateTable('stock_count')
    .set({ status: 'cancelled', cancelled_by: cancel.userId, cancelled_at: sql`now()`, cancel_reason: cancel.reason })
    .where('id', '=', countId)
    .execute();
}
