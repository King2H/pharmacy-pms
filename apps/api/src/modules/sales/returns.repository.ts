import type { PaymentMethodKind, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;
const text = (column: string) => sql<string>`${sql.ref(column)}::text`;

/**
 * Holds the sale until the transaction ends: its void and its returns take turns, so a void never meets a return
 * made at the same moment, and two returns never both take the last unit back.
 */
export async function lockSaleReversals(db: Queryable, saleId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.sale_reversal'), hashtext(${saleId}))`.execute(db);
}

export async function findSaleIdByNumber(db: Queryable, branchId: string, number: string): Promise<string | undefined> {
  const row = await db
    .selectFrom('sale')
    .select('id')
    .where('number', '=', number)
    .where('branch_id', '=', branchId)
    .executeTakeFirst();
  return row?.id;
}

export interface SaleVoidRow {
  number: string;
  reason: string;
  voidedAt: string;
  voidedBy: { id: string; name: string };
}

export async function findSaleVoid(db: Queryable, saleId: string): Promise<SaleVoidRow | null> {
  const row = await db
    .selectFrom('sale_void as v')
    .innerJoin('app_user as u', 'u.id', 'v.created_by')
    .select(['v.number', 'v.reason', iso('v.created_at').as('voidedAt'), 'u.id as userId', 'u.full_name as userName'])
    .where('v.sale_id', '=', saleId)
    .executeTakeFirst();
  if (!row) return null;
  const { userId, userName, ...voided } = row;
  return { ...voided, voidedBy: { id: userId, name: userName } };
}

export async function insertSaleVoid(
  db: Queryable,
  row: {
    saleId: string;
    number: string;
    branchId: string;
    shiftId: string;
    businessDate: string;
    reason: string;
    approvalId: string | null;
    userId: string;
  },
): Promise<void> {
  await db
    .insertInto('sale_void')
    .values({
      sale_id: row.saleId,
      number: row.number,
      branch_id: row.branchId,
      shift_id: row.shiftId,
      business_date: row.businessDate,
      reason: row.reason,
      approval_id: row.approvalId,
      created_by: row.userId,
    })
    .execute();
}

/** The sale's returns, oldest first. */
export async function findSaleReturns(
  db: Queryable,
  saleId: string,
): Promise<{ id: string; number: string; createdAt: string; total: string }[]> {
  return db
    .selectFrom('sale_return')
    .select(['id', 'number', iso('created_at').as('createdAt'), text('total').as('total')])
    .where('sale_id', '=', saleId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

/** How many of each sale line's unit returns took back, by sale line. */
export async function findReturnedQuantities(db: Queryable, saleId: string): Promise<Map<string, number>> {
  const rows = await db
    .selectFrom('sale_return_line as rl')
    .innerJoin('sale_return as r', 'r.id', 'rl.sale_return_id')
    .select(['rl.sale_line_id as saleLineId', sql<number>`sum(rl.quantity)::int`.as('quantity')])
    .where('r.sale_id', '=', saleId)
    .groupBy('rl.sale_line_id')
    .execute();
  return new Map(rows.map((row) => [row.saleLineId, row.quantity]));
}

export interface SoldLotRow {
  id: string;
  saleLineId: string;
  lotId: string;
  locationId: string;
  quantity: number;
  returned: number;
  unitCost: string;
  expiryDate: string;
  batchStatus: StockLot['batchStatus'];
}

/** The lots the sale's lines took, in the order they took them, with what returns brought back of each so far. */
export async function findSoldLots(db: Queryable, saleId: string): Promise<SoldLotRow[]> {
  return db
    .selectFrom('sale_line_lot as sl')
    .innerJoin('sale_line as l', 'l.id', 'sl.sale_line_id')
    .innerJoin('lot', 'lot.id', 'sl.lot_id')
    .innerJoin('batch as b', 'b.id', 'lot.batch_id')
    .select([
      'sl.id',
      'sl.sale_line_id as saleLineId',
      'sl.lot_id as lotId',
      'sl.location_id as locationId',
      'sl.base_quantity as quantity',
      sql<number>`(SELECT coalesce(sum(r.base_quantity), 0)::int FROM sale_return_line_lot r
                   WHERE r.sale_line_lot_id = sl.id)`.as('returned'),
      text('sl.unit_cost').as('unitCost'),
      iso('b.expiry_date').as('expiryDate'),
      sql<StockLot['batchStatus']>`b.status`.as('batchStatus'),
    ])
    .where('l.sale_id', '=', saleId)
    .orderBy('b.expiry_date')
    .orderBy('sl.lot_id')
    .orderBy('sl.location_id')
    .execute();
}

export async function findReturnByKey(
  db: Queryable,
  key: string,
): Promise<{ id: string; number: string; branchId: string; requestHash: string } | undefined> {
  return db
    .selectFrom('sale_return')
    .select(['id', 'number', 'branch_id as branchId', 'request_hash as requestHash'])
    .where('idempotency_key', '=', key)
    .executeTakeFirst();
}

export interface NewSaleReturn {
  id: string;
  number: string;
  branchId: string;
  saleId: string;
  shiftId: string;
  businessDate: string;
  reason: string;
  refundMethodId: string;
  refundReference: string | null;
  subtotal: string;
  taxTotal: string;
  rounding: string;
  total: string;
  idempotencyKey: string;
  requestHash: string;
  userId: string;
}

export interface NewReturnLine {
  id: string;
  saleLineId: string;
  quantity: number;
  baseQuantity: number;
  amount: string;
  taxAmount: string;
  disposition: 'quarantine' | 'restock';
  lots: { saleLineLotId: string; locationId: string; baseQuantity: number }[];
}

/** The return with its lines and the lots each brought back; it must add up by the time the transaction commits. */
export async function insertSaleReturn(
  db: Queryable,
  header: NewSaleReturn,
  lines: readonly NewReturnLine[],
): Promise<void> {
  await db
    .insertInto('sale_return')
    .values({
      id: header.id,
      number: header.number,
      branch_id: header.branchId,
      sale_id: header.saleId,
      shift_id: header.shiftId,
      business_date: header.businessDate,
      reason: header.reason,
      refund_method_id: header.refundMethodId,
      refund_reference: header.refundReference,
      subtotal: header.subtotal,
      tax_total: header.taxTotal,
      rounding: header.rounding,
      total: header.total,
      idempotency_key: header.idempotencyKey,
      request_hash: header.requestHash,
      created_by: header.userId,
    })
    .execute();
  await db
    .insertInto('sale_return_line')
    .values(
      lines.map((line) => ({
        id: line.id,
        sale_return_id: header.id,
        sale_line_id: line.saleLineId,
        quantity: line.quantity,
        base_quantity: line.baseQuantity,
        amount: line.amount,
        tax_amount: line.taxAmount,
        disposition: line.disposition,
      })),
    )
    .execute();
  await db
    .insertInto('sale_return_line_lot')
    .values(
      lines.flatMap((line) =>
        line.lots.map((lot) => ({
          sale_return_line_id: line.id,
          sale_line_lot_id: lot.saleLineLotId,
          location_id: lot.locationId,
          base_quantity: lot.baseQuantity,
        })),
      ),
    )
    .execute();
}

export interface SaleReturnHeaderRow {
  id: string;
  number: string;
  sale: { id: string; number: string };
  businessDate: string;
  shiftId: string;
  returnedBy: { id: string; name: string };
  createdAt: string;
  reason: string;
  refund: {
    method: { id: string; code: string; nameEn: string; nameAm: string | null; kind: PaymentMethodKind };
    reference: string | null;
  };
  subtotal: string;
  taxTotal: string;
  rounding: string;
  total: string;
}

export async function findSaleReturnHeader(
  db: Queryable,
  branchId: string,
  id: string,
): Promise<SaleReturnHeaderRow | undefined> {
  const row = await db
    .selectFrom('sale_return as r')
    .innerJoin('sale as s', 's.id', 'r.sale_id')
    .innerJoin('app_user as u', 'u.id', 'r.created_by')
    .innerJoin('payment_method as m', 'm.id', 'r.refund_method_id')
    .select([
      'r.id',
      'r.number',
      's.id as saleId',
      's.number as saleNumber',
      iso('r.business_date').as('businessDate'),
      'r.shift_id as shiftId',
      'u.id as userId',
      'u.full_name as userName',
      iso('r.created_at').as('createdAt'),
      'r.reason',
      'm.id as methodId',
      'm.code',
      'm.name_en as nameEn',
      'm.name_am as nameAm',
      sql<PaymentMethodKind>`m.kind`.as('kind'),
      'r.refund_reference as reference',
      text('r.subtotal').as('subtotal'),
      text('r.tax_total').as('taxTotal'),
      text('r.rounding').as('rounding'),
      text('r.total').as('total'),
    ])
    .where('r.id', '=', id)
    .where('r.branch_id', '=', branchId)
    .executeTakeFirst();
  if (!row) return undefined;
  const { saleId, saleNumber, userId, userName, methodId, code, nameEn, nameAm, kind, reference, ...header } = row;
  return {
    ...header,
    sale: { id: saleId, number: saleNumber },
    returnedBy: { id: userId, name: userName },
    refund: { method: { id: methodId, code, nameEn, nameAm, kind }, reference },
  };
}

export interface ReturnLineRow {
  id: string;
  lineNo: number;
  product: { id: string; internalCode: string; brandName: string };
  unit: { id: string; nameEn: string; nameAm: string | null; factor: number };
  quantity: number;
  baseQuantity: number;
  amount: string;
  taxAmount: string;
  disposition: 'quarantine' | 'restock';
}

export async function findSaleReturnLines(db: Queryable, returnId: string): Promise<ReturnLineRow[]> {
  const rows = await db
    .selectFrom('sale_return_line as rl')
    .innerJoin('sale_line as l', 'l.id', 'rl.sale_line_id')
    .innerJoin('product as p', 'p.id', 'l.product_id')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .select([
      'rl.id',
      'l.line_no as lineNo',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'u.factor',
      'rl.quantity',
      'rl.base_quantity as baseQuantity',
      text('rl.amount').as('amount'),
      text('rl.tax_amount').as('taxAmount'),
      sql<'quarantine' | 'restock'>`rl.disposition`.as('disposition'),
    ])
    .where('rl.sale_return_id', '=', returnId)
    .orderBy('l.line_no')
    .execute();
  return rows.map(({ productId, internalCode, brandName, unitId, nameEn, nameAm, factor, ...line }) => ({
    ...line,
    product: { id: productId, internalCode, brandName },
    unit: { id: unitId, nameEn, nameAm, factor },
  }));
}

export interface ReturnLotRow {
  returnLineId: string;
  lotId: string;
  batchNo: string;
  expiryDate: string;
  locationId: string;
  quantity: number;
  unitCost: string;
}

export async function findSaleReturnLots(db: Queryable, returnId: string): Promise<ReturnLotRow[]> {
  return db
    .selectFrom('sale_return_line_lot as rl')
    .innerJoin('sale_return_line as l', 'l.id', 'rl.sale_return_line_id')
    .innerJoin('sale_line_lot as sl', 'sl.id', 'rl.sale_line_lot_id')
    .innerJoin('lot', 'lot.id', 'sl.lot_id')
    .innerJoin('batch as b', 'b.id', 'lot.batch_id')
    .select([
      'l.id as returnLineId',
      'sl.lot_id as lotId',
      'b.batch_no as batchNo',
      iso('b.expiry_date').as('expiryDate'),
      'rl.location_id as locationId',
      'rl.base_quantity as quantity',
      text('sl.unit_cost').as('unitCost'),
    ])
    .where('l.sale_return_id', '=', returnId)
    .orderBy('b.expiry_date')
    .orderBy('sl.lot_id')
    .execute();
}

/** Returns by id: their numbers, for the documents that brought stock into Quarantine. */
export async function findReturnRefs(
  db: Queryable,
  ids: readonly string[],
): Promise<Map<string, { number: string; party: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('sale_return')
    .select(['id', 'number'])
    .where(sql<boolean>`id = any(${[...ids]}::uuid[])`)
    .execute();
  return new Map(rows.map((row) => [row.id, { number: row.number, party: null }]));
}

/** Sale numbers by id, for the ledger's documents (#137): sale movements carry the sale as their document. */
export async function findSaleRefs(
  db: Queryable,
  ids: readonly string[],
): Promise<Map<string, { number: string; party: string | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('sale')
    .select(['id', 'number'])
    .where(sql<boolean>`id = any(${[...ids]}::uuid[])`)
    .execute();
  return new Map(rows.map((row) => [row.id, { number: row.number, party: null }]));
}

/** Void numbers by the sales they void: `void` movements carry the sale's id as their document. */
export async function findVoidRefs(
  db: Queryable,
  saleIds: readonly string[],
): Promise<Map<string, { number: string; party: string | null }>> {
  if (saleIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('sale_void')
    .select(['sale_id as id', 'number'])
    .where(sql<boolean>`sale_id = any(${[...saleIds]}::uuid[])`)
    .execute();
  return new Map(rows.map((row) => [row.id, { number: row.number, party: null }]));
}
