import type { SupplierReturnLine, SupplierReturnQuery, SupplierReturnReason, SupplierReturnSummary } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** Ids for a return and its lines, made up front: the credit notes name the return before it is written. */
export async function newIds(db: Queryable, count: number): Promise<string[]> {
  const rows = await sql<{ id: string }>`SELECT uuidv7() AS id FROM generate_series(1, ${count}::int)`.execute(db);
  return rows.rows.map((row) => row.id);
}

/** The goods receipt each of these lots came on (paid or bonus), with its supplier; other lots are left out. */
export async function findLotReceipts(
  db: Queryable,
  lotIds: readonly string[],
): Promise<Map<string, { goodsReceiptId: string; number: string; supplierId: string; supplierName: string }>> {
  if (lotIds.length === 0) return new Map();
  const rows = await sql<{
    lotId: string;
    goodsReceiptId: string;
    number: string;
    supplierId: string;
    supplierName: string;
  }>`
    SELECT lot.id AS "lotId", r.id AS "goodsReceiptId", r.number, s.id AS "supplierId", s.name AS "supplierName"
    FROM unnest(${[...lotIds]}::uuid[]) AS lot(id)
    JOIN lot x ON x.id = lot.id
    -- A lot made by a batch correction (#167) came on its origin's receipt line.
    JOIN goods_receipt_line rl ON rl.lot_id = coalesce(x.origin_lot_id, x.id)
      OR rl.bonus_lot_id = coalesce(x.origin_lot_id, x.id)
    JOIN goods_receipt r ON r.id = rl.goods_receipt_id
    JOIN supplier s ON s.id = r.supplier_id`.execute(db);
  return new Map(rows.rows.map(({ lotId, ...receipt }) => [lotId, receipt]));
}

export async function insertSupplierReturn(
  db: Queryable,
  supplierReturn: {
    id: string;
    number: string;
    branchId: string;
    supplierId: string;
    businessDate: string;
    reason: SupplierReturnReason;
    note: string | null;
    supplierReference: string | null;
    requestCredit: boolean;
    value: string;
    creditDue: string;
    userId: string | null;
  },
): Promise<void> {
  await db
    .insertInto('supplier_return')
    .values({
      id: supplierReturn.id,
      number: supplierReturn.number,
      branch_id: supplierReturn.branchId,
      supplier_id: supplierReturn.supplierId,
      business_date: supplierReturn.businessDate,
      reason: supplierReturn.reason,
      note: supplierReturn.note,
      supplier_reference: supplierReturn.supplierReference,
      request_credit: supplierReturn.requestCredit,
      value: supplierReturn.value,
      credit_due: supplierReturn.creditDue,
      created_by: supplierReturn.userId,
    })
    .execute();
}

export async function insertSupplierReturnLines(
  db: Queryable,
  supplierReturnId: string,
  lines: readonly {
    id: string;
    lotId: string;
    locationId: string;
    quantity: number;
    unitCost: string;
    goodsReceiptId: string | null;
  }[],
): Promise<void> {
  await db
    .insertInto('supplier_return_line')
    .values(
      lines.map((line, index) => ({
        id: line.id,
        supplier_return_id: supplierReturnId,
        line_no: index + 1,
        lot_id: line.lotId,
        location_id: line.locationId,
        quantity: line.quantity,
        unit_cost: line.unitCost,
        goods_receipt_id: line.goodsReceiptId,
      })),
    )
    .execute();
}

/** With money: the service fills in what was credited and leaves costs out for those who may not see them. */
export type SupplierReturnSummaryRow = Omit<SupplierReturnSummary, 'value' | 'creditDue' | 'credited'> & {
  value: string;
  creditDue: string;
};

function summaries(db: Queryable, branchId: string) {
  return db
    .selectFrom('supplier_return as sr')
    .innerJoin('supplier as s', 's.id', 'sr.supplier_id')
    .leftJoin('app_user as creator', 'creator.id', 'sr.created_by')
    .select([
      'sr.id',
      'sr.number',
      sql<SupplierReturnSummary['supplier']>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as(
        'supplier',
      ),
      sql<SupplierReturnReason>`sr.reason`.as('reason'),
      sql<string>`sr.business_date::text`.as('businessDate'),
      sql<number>`(SELECT count(*)::int FROM supplier_return_line l WHERE l.supplier_return_id = sr.id)`.as('lines'),
      sql<number>`(SELECT coalesce(sum(l.quantity), 0)::int FROM supplier_return_line l
        WHERE l.supplier_return_id = sr.id)`.as('quantity'),
      sql<string>`sr.value::text`.as('value'),
      sql<string>`sr.credit_due::text`.as('creditDue'),
      'creator.full_name as createdBy',
      sql<string>`to_json(sr.created_at)#>>'{}'`.as('createdAt'),
    ])
    .where('sr.branch_id', '=', branchId);
}

export type SupplierReturnHeader = Omit<SupplierReturnSummaryRow, 'lines'> & {
  note: string | null;
  supplierReference: string | null;
  requestCredit: boolean;
};

/** The return, only if it belongs to the branch. */
export async function findSupplierReturnHeader(
  db: Queryable,
  branchId: string,
  id: string,
): Promise<SupplierReturnHeader | undefined> {
  const row = await summaries(db, branchId)
    .select(['sr.note', 'sr.supplier_reference as supplierReference', 'sr.request_credit as requestCredit'])
    .where('sr.id', '=', id)
    .executeTakeFirst();
  // The summary's line count is replaced by the lines themselves.
  return row;
}

export type SupplierReturnLineRow = Omit<SupplierReturnLine, 'unitCost' | 'value'> & {
  unitCost: string;
  value: string;
};

export async function findSupplierReturnLines(db: Queryable, id: string): Promise<SupplierReturnLineRow[]> {
  const rows = await sql<SupplierReturnLineRow>`
    SELECT rl.line_no AS "lineNo",
      jsonb_build_object('id', l.id, 'batchId', b.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision) AS lot,
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
      rl.quantity, rl.unit_cost::text AS "unitCost", (rl.quantity * rl.unit_cost)::text AS value,
      CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'number', r.number) END AS "goodsReceipt"
    FROM supplier_return_line rl
    JOIN lot l ON l.id = rl.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN location loc ON loc.id = rl.location_id
    LEFT JOIN goods_receipt r ON r.id = rl.goods_receipt_id
    WHERE rl.supplier_return_id = ${id}
    ORDER BY rl.line_no`.execute(db);
  return rows.rows;
}

/** The branch's returns to suppliers, newest first. */
export async function findSupplierReturns(
  db: Queryable,
  branchId: string,
  query: SupplierReturnQuery,
): Promise<{ returns: SupplierReturnSummaryRow[]; total: number }> {
  let base = summaries(db, branchId);
  if (query.supplierId) base = base.where('sr.supplier_id', '=', query.supplierId);
  const [returns, count] = await Promise.all([
    base
      .orderBy('sr.created_at', 'desc')
      .orderBy('sr.id', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    base
      .clearSelect()
      .select(sql<number>`count(*)::int`.as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { returns, total: count.total };
}

/** Numbers and suppliers of these returns: what the batch trace shows of a return to the supplier. */
export async function findSupplierReturnRefs(
  db: Queryable,
  ids: readonly string[],
): Promise<Map<string, { number: string; party: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('supplier_return as sr')
    .innerJoin('supplier as s', 's.id', 'sr.supplier_id')
    .select(['sr.id', 'sr.number', 's.name as party'])
    .where('sr.id', 'in', [...ids])
    .execute();
  return new Map(rows.map((row) => [row.id, { number: row.number, party: row.party }]));
}
