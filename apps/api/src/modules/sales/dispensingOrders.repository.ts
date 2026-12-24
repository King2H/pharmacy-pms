import {
  searchTokens,
  type DispensingOrder,
  type DispensingOrderQuery,
  type DispensingOrderStatus,
  type DispensingOrderSummary,
} from '@pms/shared';
import { sql, type SqlBool } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;

/** `%`, `_` and `\` typed in a search are matched as themselves. */
const containing = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

export interface NewDispensingOrder {
  number: string;
  branchId: string;
  prescriptionId: string | null;
  note: string;
  preparedBy: string;
  lines: readonly { unitId: string; quantity: number; prescriptionItemId: string | null }[];
}

/** Records a prepared order and its lines, in counter order. */
export async function insertDispensingOrder(db: Queryable, order: NewDispensingOrder): Promise<string> {
  const { id } = await db
    .insertInto('dispensing_order')
    .values({
      number: order.number,
      branch_id: order.branchId,
      prescription_id: order.prescriptionId,
      note: order.note,
      prepared_by: order.preparedBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('dispensing_order_line')
    .values(
      order.lines.map((line, index) => ({
        dispensing_order_id: id,
        line_no: index + 1,
        product_unit_id: line.unitId,
        quantity: line.quantity,
        prescription_item_id: line.prescriptionItemId,
      })),
    )
    .execute();
  return id;
}

/** The branch's order, locked until the transaction ends, so two desks cannot both act on it. */
export async function lockDispensingOrder(db: Queryable, branchId: string, id: string) {
  return db
    .selectFrom('dispensing_order')
    .select([
      'id',
      'number',
      sql<DispensingOrderStatus>`status`.as('status'),
      'prescription_id as prescriptionId',
      'verified_by as verifiedBy',
    ])
    .where('id', '=', id)
    .where('branch_id', '=', branchId)
    .forUpdate()
    .executeTakeFirst();
}

/** The order's lines as a sale takes them. */
export async function dispensingOrderLines(
  db: Queryable,
  id: string,
): Promise<{ unitId: string; quantity: number; prescriptionItemId: string | null }[]> {
  return db
    .selectFrom('dispensing_order_line')
    .select(['product_unit_id as unitId', 'quantity', 'prescription_item_id as prescriptionItemId'])
    .where('dispensing_order_id', '=', id)
    .orderBy('line_no')
    .execute();
}

export async function markVerified(
  db: Queryable,
  id: string,
  verifiedBy: string,
  counsellingNote: string | null,
): Promise<void> {
  await db
    .updateTable('dispensing_order')
    .set({ status: 'verified', verified_by: verifiedBy, verified_at: sql`now()`, counselling_note: counsellingNote })
    .where('id', '=', id)
    .execute();
}

export async function markCancelled(db: Queryable, id: string, cancelledBy: string, reason: string): Promise<void> {
  await db
    .updateTable('dispensing_order')
    .set({ status: 'cancelled', cancelled_by: cancelledBy, cancelled_at: sql`now()`, cancel_reason: reason })
    .where('id', '=', id)
    .execute();
}

export async function markPaid(db: Queryable, id: string, saleId: string): Promise<void> {
  await db.updateTable('dispensing_order').set({ status: 'paid', sale_id: saleId }).where('id', '=', id).execute();
}

/**
 * The orders as they are listed. The patient is shown, and searched, only to a reader who may see patient records
 * (`withPatient`); others see the prescription's number alone.
 */
function summaryQuery(db: Queryable, branchId: string, withPatient: boolean) {
  return db
    .selectFrom('dispensing_order as o')
    .innerJoin('app_user as pu', 'pu.id', 'o.prepared_by')
    .leftJoin('app_user as vu', 'vu.id', 'o.verified_by')
    .leftJoin('app_user as cu', 'cu.id', 'o.cancelled_by')
    .leftJoin('prescription as rx', 'rx.id', 'o.prescription_id')
    .leftJoin('patient as pt', 'pt.id', 'rx.patient_id')
    .leftJoin('sale as s', 's.id', 'o.sale_id')
    .select([
      'o.id',
      'o.number',
      sql<DispensingOrderStatus>`o.status`.as('status'),
      'o.note',
      sql<DispensingOrderSummary['prescription']>`CASE WHEN rx.id IS NULL THEN NULL
        ELSE json_build_object('id', rx.id, 'number', rx.number, 'kind', rx.kind, 'serialNumber', rx.serial_number)
        END`.as('prescription'),
      (withPatient
        ? sql<DispensingOrderSummary['patient']>`CASE WHEN pt.id IS NULL THEN NULL
            ELSE json_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name) END`
        : sql<null>`NULL::json`
      ).as('patient'),
      sql<boolean>`EXISTS (SELECT 1 FROM dispensing_order_line l
        JOIN product_unit u ON u.id = l.product_unit_id JOIN product p ON p.id = u.product_id
        WHERE l.dispensing_order_id = o.id AND p.product_class = 'controlled')`.as('controlled'),
      sql<number>`(SELECT count(*)::int FROM dispensing_order_line l WHERE l.dispensing_order_id = o.id)`.as(
        'lineCount',
      ),
      sql<DispensingOrderSummary['preparedBy']>`json_build_object('id', pu.id, 'name', pu.full_name)`.as('preparedBy'),
      iso('o.prepared_at').as('preparedAt'),
      sql<DispensingOrderSummary['verifiedBy']>`CASE WHEN vu.id IS NULL THEN NULL
        ELSE json_build_object('id', vu.id, 'name', vu.full_name) END`.as('verifiedBy'),
      sql<string | null>`to_json(o.verified_at)#>>'{}'`.as('verifiedAt'),
      sql<DispensingOrderSummary['cancelled']>`CASE WHEN cu.id IS NULL THEN NULL
        ELSE json_build_object('by', json_build_object('id', cu.id, 'name', cu.full_name),
          'at', to_json(o.cancelled_at)#>>'{}', 'reason', o.cancel_reason) END`.as('cancelled'),
      sql<DispensingOrderSummary['sale']>`CASE WHEN s.id IS NULL THEN NULL
        ELSE json_build_object('id', s.id, 'number', s.number) END`.as('sale'),
      'o.counselling_note as counsellingNote',
    ])
    .where('o.branch_id', '=', branchId);
}

/** The branch's orders, newest first, found by search and status, a page at a time. */
export async function findDispensingOrders(
  db: Queryable,
  branchId: string,
  query: DispensingOrderQuery,
  withPatient: boolean,
): Promise<{ orders: DispensingOrderSummary[]; total: number }> {
  let filtered = summaryQuery(db, branchId, withPatient);
  for (const token of query.search ? searchTokens(query.search) : []) {
    const like = containing(token);
    filtered = filtered.where(
      withPatient
        ? sql<SqlBool>`(pms_search_key(concat_ws(' ', o.number, rx.number, o.note, pu.full_name)) LIKE ${like}
            OR pt.search_text LIKE ${like})`
        : sql<SqlBool>`pms_search_key(concat_ws(' ', o.number, rx.number, o.note, pu.full_name)) LIKE ${like}`,
    );
  }
  if (query.status) filtered = filtered.where('o.status', '=', query.status);
  if (query.payable !== undefined) {
    const payable = sql<SqlBool>`(o.status = 'verified' OR (o.status = 'open' AND o.prescription_id IS NULL))`;
    filtered = filtered.where(query.payable ? payable : sql<SqlBool>`NOT ${payable}`);
  }
  const [rows, count] = await Promise.all([
    filtered
      .orderBy('o.prepared_at', 'desc')
      .orderBy('o.id', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { orders: rows.map(({ counsellingNote: _note, ...order }) => order), total: Number(count.total) };
}

/** One order of the branch, with its lines. */
export async function findDispensingOrder(
  db: Queryable,
  branchId: string,
  id: string,
  withPatient: boolean,
): Promise<Omit<DispensingOrder, 'allergyCheck'> | undefined> {
  const header = await summaryQuery(db, branchId, withPatient).where('o.id', '=', id).executeTakeFirst();
  if (!header) return undefined;
  const rows = await db
    .selectFrom('dispensing_order_line as l')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .leftJoin('prescription_item as i', 'i.id', 'l.prescription_item_id')
    .select([
      'l.line_no as lineNo',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      sql<DispensingOrder['lines'][number]['product']['productClass']>`p.product_class`.as('productClass'),
      'p.generic_id as genericId',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'l.quantity',
      sql<number>`l.quantity * u.factor`.as('baseQuantity'),
      'i.id as itemId',
      'i.line_no as itemLineNo',
    ])
    .where('l.dispensing_order_id', '=', id)
    .orderBy('l.line_no')
    .execute();
  return {
    ...header,
    lines: rows.map((row) => ({
      lineNo: row.lineNo,
      product: {
        id: row.productId,
        internalCode: row.internalCode,
        brandName: row.brandName,
        productClass: row.productClass,
        genericId: row.genericId,
      },
      unit: { id: row.unitId, nameEn: row.nameEn, nameAm: row.nameAm },
      quantity: row.quantity,
      baseQuantity: row.baseQuantity,
      prescriptionItem: row.itemId === null ? null : { id: row.itemId, lineNo: row.itemLineNo as number },
    })),
  };
}
