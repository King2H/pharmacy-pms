import type { PurchaseOrderQuery, PurchaseOrderStatus } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export interface OrderHeader {
  id: string;
  number: string;
  branchId: string;
  supplierId: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  notes: string | null;
  cancelReason: string | null;
  createdAt: string;
  sentAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
}

export interface OrderLineRow {
  id: string;
  lineNo: number;
  productId: string;
  internalCode: string;
  brandName: string;
  productUnitId: string;
  unitNameEn: string;
  unitNameAm: string | null;
  factor: number;
  quantity: number;
  estUnitCost: string | null;
  receivedBaseQty: number;
}

export async function insertOrder(
  db: Queryable,
  order: {
    number: string;
    branchId: string;
    supplierId: string;
    orderDate: string;
    expectedDate: string | null;
    notes: string | null;
    userId: string | null;
  },
): Promise<string> {
  const row = await db
    .insertInto('purchase_order')
    .values({
      number: order.number,
      branch_id: order.branchId,
      supplier_id: order.supplierId,
      order_date: order.orderDate,
      expected_date: order.expectedDate,
      notes: order.notes,
      created_by: order.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateOrderHeader(
  db: Queryable,
  orderId: string,
  changes: { supplierId: string; expectedDate: string | null; notes: string | null },
): Promise<void> {
  await db
    .updateTable('purchase_order')
    .set({
      supplier_id: changes.supplierId,
      expected_date: changes.expectedDate,
      notes: changes.notes,
      updated_at: sql`now()`,
    })
    .where('id', '=', orderId)
    .execute();
}

/** Replaces a draft's lines, numbered in the given order. */
export async function replaceOrderLines(
  db: Queryable,
  orderId: string,
  lines: readonly { productUnitId: string; quantity: number; estUnitCost: string | null }[],
): Promise<void> {
  await db.deleteFrom('purchase_order_line').where('purchase_order_id', '=', orderId).execute();
  if (lines.length === 0) return;
  await db
    .insertInto('purchase_order_line')
    .values(
      lines.map((line, index) => ({
        purchase_order_id: orderId,
        line_no: index + 1,
        product_unit_id: line.productUnitId,
        quantity: line.quantity,
        est_unit_cost: line.estUnitCost,
      })),
    )
    .execute();
}

export async function setOrderStatus(
  db: Queryable,
  orderId: string,
  status: Exclude<PurchaseOrderStatus, 'draft' | 'partially_received'>,
  cancelReason: string | null = null,
): Promise<void> {
  const at = sql<Date>`now()`;
  await db
    .updateTable('purchase_order')
    .set({
      status,
      cancel_reason: cancelReason,
      updated_at: at,
      ...(status === 'sent' ? { sent_at: at } : status === 'closed' ? { closed_at: at } : { cancelled_at: at }),
    })
    .where('id', '=', orderId)
    .execute();
}

function headerQuery(db: Queryable) {
  return db
    .selectFrom('purchase_order as o')
    .select([
      'o.id',
      'o.number',
      'o.branch_id as branchId',
      'o.supplier_id as supplierId',
      sql<PurchaseOrderStatus>`o.status`.as('status'),
      'o.order_date as orderDate',
      'o.expected_date as expectedDate',
      'o.notes',
      'o.cancel_reason as cancelReason',
      sql<string>`to_json(o.created_at)#>>'{}'`.as('createdAt'),
      sql<string | null>`to_json(o.sent_at)#>>'{}'`.as('sentAt'),
      sql<string | null>`to_json(o.closed_at)#>>'{}'`.as('closedAt'),
      sql<string | null>`to_json(o.cancelled_at)#>>'{}'`.as('cancelledAt'),
    ]);
}

/** The order, only if it belongs to the branch. `lock`: for the transaction that changes it. */
export async function findOrderHeader(
  db: Queryable,
  branchId: string,
  orderId: string,
  lock = false,
): Promise<OrderHeader | undefined> {
  let query = headerQuery(db).where('o.id', '=', orderId).where('o.branch_id', '=', branchId);
  if (lock) query = query.forUpdate();
  return query.executeTakeFirst();
}

export async function findOrderLines(db: Queryable, orderId: string): Promise<OrderLineRow[]> {
  return db
    .selectFrom('purchase_order_line as l')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .select([
      'l.id',
      'l.line_no as lineNo',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'u.id as productUnitId',
      'u.name_en as unitNameEn',
      'u.name_am as unitNameAm',
      'u.factor',
      'l.quantity',
      'l.est_unit_cost as estUnitCost',
      'l.received_base_qty as receivedBaseQty',
    ])
    .where('l.purchase_order_id', '=', orderId)
    .orderBy('l.line_no')
    .execute();
}

export interface OrderListRow {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  supplier: { id: string; code: string; name: string };
  orderDate: string;
  expectedDate: string | null;
  lines: number;
  /** Raw sum of quantity × cost per line; rounded by the service. */
  lineCosts: { quantity: number; estUnitCost: string | null }[];
}

const OPEN: PurchaseOrderStatus[] = ['draft', 'sent', 'partially_received'];

export async function findOrders(
  db: Queryable,
  branchId: string,
  query: PurchaseOrderQuery,
): Promise<{ orders: OrderListRow[]; total: number }> {
  let base = db.selectFrom('purchase_order as o').where('o.branch_id', '=', branchId);
  if (query.status === 'open') base = base.where('o.status', 'in', OPEN);
  else if (query.status !== 'all') base = base.where('o.status', '=', query.status);
  if (query.supplierId) base = base.where('o.supplier_id', '=', query.supplierId);
  const [{ total }] = (await base.select(sql<string>`count(*)`.as('total')).execute()) as [{ total: string }];
  const orders = await base
    .innerJoin('supplier as s', 's.id', 'o.supplier_id')
    .select([
      'o.id',
      'o.number',
      sql<PurchaseOrderStatus>`o.status`.as('status'),
      sql<OrderListRow['supplier']>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      'o.order_date as orderDate',
      'o.expected_date as expectedDate',
      sql<OrderListRow['lineCosts']>`coalesce((SELECT jsonb_agg(jsonb_build_object('quantity', l.quantity,
          'estUnitCost', l.est_unit_cost::text) ORDER BY l.line_no)
        FROM purchase_order_line l WHERE l.purchase_order_id = o.id), '[]'::jsonb)`.as('lineCosts'),
    ])
    .orderBy('o.order_date', 'desc')
    .orderBy('o.number', 'desc')
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .execute();
  return { orders: orders.map((order) => ({ ...order, lines: order.lineCosts.length })), total: Number(total) };
}

/** Base units of each product still to come on the branch's sent and partly received orders. */
export async function findOnOrder(db: Queryable, branchId: string): Promise<Map<string, number>> {
  const rows = await sql<{ productId: string; qty: string }>`
    SELECT u.product_id AS "productId", sum(greatest(l.quantity * u.factor - l.received_base_qty, 0))::text AS qty
    FROM purchase_order o
    JOIN purchase_order_line l ON l.purchase_order_id = o.id
    JOIN product_unit u ON u.id = l.product_unit_id
    WHERE o.branch_id = ${branchId} AND o.status IN ('sent', 'partially_received')
    GROUP BY u.product_id`.execute(db);
  return new Map(rows.rows.map((row) => [row.productId, Number(row.qty)]));
}

/** Adds base units received to the order's lines (#53): the one change a sent order's lines allow. */
export async function addReceivedQuantities(db: Queryable, received: ReadonlyMap<string, number>): Promise<void> {
  for (const [lineId, baseQuantity] of received) {
    await db
      .updateTable('purchase_order_line')
      .set({ received_base_qty: sql<number>`received_base_qty + ${baseQuantity}` })
      .where('id', '=', lineId)
      .execute();
  }
}

export async function setReceivingStatus(
  db: Queryable,
  orderId: string,
  status: 'partially_received' | 'closed',
): Promise<void> {
  const at = sql<Date>`now()`;
  await db
    .updateTable('purchase_order')
    .set({ status, updated_at: at, ...(status === 'closed' ? { closed_at: at } : {}) })
    .where('id', '=', orderId)
    .execute();
}
