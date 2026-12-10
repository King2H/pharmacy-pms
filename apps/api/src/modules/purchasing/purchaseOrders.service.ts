import {
  businessDate,
  type CancelPurchaseOrderRequest,
  type CreatePurchaseOrderRequest,
  type PurchaseOrder,
  type PurchaseOrderListResponse,
  type PurchaseOrderQuery,
  type ReorderSuggestion,
  type UpdatePurchaseOrderRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { unitsByIds, unitsOfProducts } from '../catalogue/index.js';
import { findReorderCandidates } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findLetterhead, type BranchRow } from '../organization/index.js';
import { findSupplier } from '../suppliers/index.js';
import {
  assertCan,
  inPurchaseUnits,
  lineTotal,
  NEXT_STATUS,
  orderTotal,
  suggestedBaseQuantity,
} from './purchaseOrder.policy.js';
import {
  findOnOrder,
  findOrderHeader,
  findOrderLines,
  findOrders,
  insertOrder,
  replaceOrderLines,
  setOrderStatus,
  updateOrderHeader,
  type OrderHeader,
} from './purchaseOrders.repository.js';

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/** The order's supplier must be active, its lines active purchasable units of active products. */
async function checkOrder(db: Queryable, input: CreatePurchaseOrderRequest, orderDate: string): Promise<void> {
  const supplier = await findSupplier(db, input.supplierId);
  if (!supplier || !supplier.isActive) throw fieldError('No such active supplier', ['supplierId']);
  if (input.expectedDate !== null && input.expectedDate < orderDate) {
    throw fieldError('Not before the order date', ['expectedDate']);
  }
  const units = new Map(
    (
      await unitsByIds(
        db,
        input.lines.map((line) => line.productUnitId),
      )
    ).map((u) => [u.unitId, u]),
  );
  input.lines.forEach((line, index) => {
    const unit = units.get(line.productUnitId);
    if (!unit || !unit.productActive || !unit.unitActive || !unit.unitPurchasable) {
      throw fieldError('Not an active unit that can be purchased', ['lines', index, 'productUnitId']);
    }
  });
}

async function orderOrFail(db: Queryable, branchId: string, orderId: string, lock = false): Promise<OrderHeader> {
  const order = await findOrderHeader(db, branchId, orderId, lock);
  if (!order) throw new NotFoundError('No such purchase order', { id: orderId });
  return order;
}

/** Use case: one order of the signed-in branch, with what its printed form needs. */
export async function getPurchaseOrder(db: Queryable, branchId: string, orderId: string): Promise<PurchaseOrder> {
  const header = await orderOrFail(db, branchId, orderId);
  const [lines, letterhead, supplier] = await Promise.all([
    findOrderLines(db, orderId),
    findLetterhead(db, branchId),
    findSupplier(db, header.supplierId),
  ]);
  if (!letterhead || !supplier) throw new Error(`Purchase order ${orderId} lost its branch or supplier`);
  return {
    id: header.id,
    number: header.number,
    status: header.status,
    ...letterhead,
    supplier: {
      id: supplier.id,
      code: supplier.code,
      name: supplier.name,
      tin: supplier.tin,
      phone: supplier.phone,
      email: supplier.email,
      address: supplier.address,
    },
    orderDate: header.orderDate,
    expectedDate: header.expectedDate,
    notes: header.notes,
    cancelReason: header.cancelReason,
    lines: lines.map((line) => ({
      ...line,
      estLineTotal: lineTotal(line.quantity, line.estUnitCost)?.toFixed(2) ?? null,
    })),
    estTotal: orderTotal(lines).toFixed(2),
    createdAt: header.createdAt,
    sentAt: header.sentAt,
    closedAt: header.closedAt,
    cancelledAt: header.cancelledAt,
  };
}

/** Use case: the branch's orders, newest first; open ones (draft, sent, partly received) unless asked otherwise. */
export async function listPurchaseOrders(
  db: Queryable,
  branchId: string,
  query: PurchaseOrderQuery,
): Promise<PurchaseOrderListResponse> {
  const { orders, total } = await findOrders(db, branchId, query);
  return {
    orders: orders.map(({ lineCosts, ...order }) => ({ ...order, estTotal: orderTotal(lineCosts).toFixed(2) })),
    total,
  };
}

/** Use case: start a draft. It takes its number now, from the branch's PO series. */
export async function createPurchaseOrder(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: CreatePurchaseOrderRequest,
  now = new Date(),
): Promise<PurchaseOrder> {
  const id = await withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    const orderDate = businessDate(now, branch.timeZone);
    await checkOrder(tx, input, orderDate);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'PO', businessDate: orderDate });
    const orderId = await insertOrder(tx, {
      number,
      branchId,
      supplierId: input.supplierId,
      orderDate,
      expectedDate: input.expectedDate,
      notes: input.notes,
      userId: actor.userId,
    });
    await replaceOrderLines(tx, orderId, input.lines);
    await recordAuditEvent(tx, {
      actor,
      action: 'purchase_order.created',
      entityId: orderId,
      data: { number, supplierId: input.supplierId, lines: input.lines.length },
    });
    return orderId;
  });
  return getPurchaseOrder(db, branchId, id);
}

/** Use case: change a draft: its supplier, expected date, notes and all its lines. */
export async function updatePurchaseOrder(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  orderId: string,
  input: UpdatePurchaseOrderRequest,
): Promise<PurchaseOrder> {
  await withTransaction(db, async (tx) => {
    const order = await orderOrFail(tx, branchId, orderId, true);
    assertCan('edit', order.status);
    await checkOrder(tx, input, order.orderDate);
    await updateOrderHeader(tx, orderId, input);
    await replaceOrderLines(tx, orderId, input.lines);
    await recordAuditEvent(tx, {
      actor,
      action: 'purchase_order.updated',
      entityId: orderId,
      data: { number: order.number, supplierId: input.supplierId, lines: input.lines.length },
    });
  });
  return getPurchaseOrder(db, branchId, orderId);
}

/** Use case: send a draft to its supplier. It needs a line and an active supplier; afterwards it never changes. */
export async function sendPurchaseOrder(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  orderId: string,
): Promise<PurchaseOrder> {
  await withTransaction(db, async (tx) => {
    const order = await orderOrFail(tx, branchId, orderId, true);
    assertCan('send', order.status);
    const lines = await findOrderLines(tx, orderId);
    if (lines.length === 0) throw fieldError('An order needs at least one line to be sent', ['lines']);
    await checkOrder(
      tx,
      {
        supplierId: order.supplierId,
        expectedDate: order.expectedDate,
        notes: order.notes,
        lines: lines.map((line) => ({ ...line })),
      },
      order.orderDate,
    );
    await setOrderStatus(tx, orderId, NEXT_STATUS.send);
    await recordAuditEvent(tx, {
      actor,
      action: 'purchase_order.sent',
      entityId: orderId,
      data: { number: order.number, supplierId: order.supplierId, estTotal: orderTotal(lines).toFixed(2) },
    });
  });
  return getPurchaseOrder(db, branchId, orderId);
}

/** Use case: cancel a draft or a sent order that nothing was received against, saying why. */
export async function cancelPurchaseOrder(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  orderId: string,
  input: CancelPurchaseOrderRequest,
): Promise<PurchaseOrder> {
  await withTransaction(db, async (tx) => {
    const order = await orderOrFail(tx, branchId, orderId, true);
    assertCan('cancel', order.status);
    await setOrderStatus(tx, orderId, NEXT_STATUS.cancel, input.reason);
    await recordAuditEvent(tx, {
      actor,
      action: 'purchase_order.cancelled',
      entityId: orderId,
      data: { number: order.number, from: order.status, reason: input.reason },
    });
  });
  return getPurchaseOrder(db, branchId, orderId);
}

/** Use case: close a partly received order: the rest will not come, and it no longer counts as on order. */
export async function closePurchaseOrder(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  orderId: string,
): Promise<PurchaseOrder> {
  await withTransaction(db, async (tx) => {
    const order = await orderOrFail(tx, branchId, orderId, true);
    assertCan('close', order.status);
    await setOrderStatus(tx, orderId, NEXT_STATUS.close);
    await recordAuditEvent(tx, {
      actor,
      action: 'purchase_order.closed',
      entityId: orderId,
      data: { number: order.number },
    });
  });
  return getPurchaseOrder(db, branchId, orderId);
}

/**
 * Use case: what to order (FR-INV-6): products at or below their reorder level at the branch, counting what is
 * already on sent orders, each in its largest purchasable unit.
 */
export async function reorderSuggestions(
  db: Queryable,
  branchId: string,
  now = new Date(),
): Promise<ReorderSuggestion[]> {
  const branch = await branchOf(db, branchId);
  const [candidates, onOrder] = await Promise.all([
    findReorderCandidates(db, branchId, businessDate(now, branch.timeZone)),
    findOnOrder(db, branchId),
  ]);
  const units = await unitsOfProducts(
    db,
    candidates.map((candidate) => candidate.productId),
  );
  const suggestions: ReorderSuggestion[] = [];
  for (const candidate of candidates) {
    const ordered = onOrder.get(candidate.productId) ?? 0;
    const base = suggestedBaseQuantity({ ...candidate, onOrder: ordered });
    const unit = units
      .filter((u) => u.productId === candidate.productId && u.productActive && u.unitActive && u.unitPurchasable)
      .at(-1);
    if (base === null || !unit) continue;
    suggestions.push({
      productId: candidate.productId,
      internalCode: unit.internalCode,
      brandName: unit.brandName,
      onHand: candidate.onHand,
      onOrder: ordered,
      reorderLevel: candidate.reorderLevel,
      productUnitId: unit.unitId,
      unitNameEn: unit.nameEn,
      unitNameAm: unit.nameAm,
      factor: unit.factor,
      quantity: inPurchaseUnits(base, unit.factor),
    });
  }
  return suggestions.sort((a, b) => a.brandName.localeCompare(b.brandName));
}
