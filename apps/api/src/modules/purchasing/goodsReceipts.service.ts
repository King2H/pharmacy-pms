import {
  businessDate,
  Money,
  type CancelGoodsReceiptRequest,
  type CreateGoodsReceiptRequest,
  type GoodsReceipt,
  type GoodsReceiptIssue,
  type GoodsReceiptListResponse,
  type GoodsReceiptQuery,
  type PostGoodsReceiptRequest,
  type UpdateGoodsReceiptRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { unitsByIds } from '../catalogue/index.js';
import { findLastLotCosts, receiveStock, type ReceiptLine } from '../inventory/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, findBranchLocations, type BranchRow, postingDate } from '../organization/index.js';
import { recordSupplierInvoice } from '../payables/index.js';
import { findCurrentUnitPrices } from '../pricing/index.js';
import { readSettings } from '../settings/index.js';
import { findSupplier } from '../suppliers/index.js';
import {
  assertCanReceipt,
  checkReceipt,
  hasErrors,
  hasWarnings,
  plannedLots,
  type PlannedLot,
  receiptLineTotal,
  receiptTotal,
} from './goodsReceipt.policy.js';
import {
  findOrderLinesForReceiving,
  findReceiptHeader,
  findReceiptLines,
  findReceipts,
  insertReceipt,
  invoiceReceived,
  markCancelled,
  markPosted,
  replaceReceiptLines,
  setLineLots,
  updateReceiptHeader,
  type ReceiptHeader,
  type ReceiptLineRow,
} from './goodsReceipts.repository.js';
import { assertCan, statusAfterReceiving } from './purchaseOrder.policy.js';
import { addReceivedQuantities, findOrderHeader, setReceivingStatus } from './purchaseOrders.repository.js';

const fieldError = (message: string, path: (string | number)[]) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

async function branchOf(db: Queryable, branchId: string): Promise<BranchRow> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/**
 * What a draft must reference to be saved: an active supplier, an order of the branch from that supplier that is
 * open for receiving, units that can be purchased, the branch's active locations, and lines of that order for the
 * same product. What may change before posting (expiry, costs, the invoice) is checked by `checkReceipt` instead.
 */
async function checkReferences(db: Queryable, branchId: string, input: CreateGoodsReceiptRequest): Promise<void> {
  const supplier = await findSupplier(db, input.supplierId);
  if (!supplier || !supplier.isActive) throw fieldError('No such active supplier', ['supplierId']);
  const orderLines = new Map<string, string>();
  if (input.purchaseOrderId !== null) {
    const order = await findOrderHeader(db, branchId, input.purchaseOrderId);
    if (!order) throw fieldError('No such purchase order at this branch', ['purchaseOrderId']);
    if (order.supplierId !== input.supplierId) {
      throw fieldError('The purchase order is from another supplier', ['purchaseOrderId']);
    }
    if (!['sent', 'partially_received'].includes(order.status)) {
      throw fieldError('The purchase order is not open for receiving', ['purchaseOrderId']);
    }
    for (const line of await findOrderLinesForReceiving(db, order.id)) orderLines.set(line.id, line.productId);
  }
  const [units, locations] = await Promise.all([
    unitsByIds(
      db,
      input.lines.map((line) => line.productUnitId),
    ),
    findBranchLocations(db, branchId),
  ]);
  const unitById = new Map(units.map((unit) => [unit.unitId, unit]));
  const active = new Set(locations.filter((location) => location.isActive).map((location) => location.id));
  input.lines.forEach((line, index) => {
    const unit = unitById.get(line.productUnitId);
    if (!unit || !unit.productActive || !unit.unitActive || !unit.unitPurchasable) {
      throw fieldError('Not an active unit that can be purchased', ['lines', index, 'productUnitId']);
    }
    if (!active.has(line.locationId)) {
      throw fieldError('Not an active location of this branch', ['lines', index, 'locationId']);
    }
    if (line.purchaseOrderLineId !== null && orderLines.get(line.purchaseOrderLineId) !== unit.productId) {
      throw fieldError('Not a line of the purchase order for this product', ['lines', index, 'purchaseOrderLineId']);
    }
  });
}

const newLines = (input: CreateGoodsReceiptRequest) =>
  input.lines.map((line) => ({
    purchaseOrderLineId: line.purchaseOrderLineId,
    productUnitId: line.productUnitId,
    batchNo: line.batchNo,
    mfgDate: line.mfgDate,
    expiryDate: line.expiry.date,
    expiryPrecision: line.expiry.precision,
    paidQty: line.paidQty,
    bonusQty: line.bonusQty,
    unitCost: line.unitCost,
    lineTotal: receiptLineTotal(line.paidQty, line.unitCost).toFixed(2),
    locationId: line.locationId,
  }));

async function receiptOrFail(db: Queryable, branchId: string, id: string, lock = false): Promise<ReceiptHeader> {
  const receipt = await findReceiptHeader(db, branchId, id, lock);
  if (!receipt) throw new NotFoundError('No such goods receipt', { id });
  return receipt;
}

/** Everything `checkReceipt` needs about a draft, read in a few queries. */
async function issuesOf(
  db: Queryable,
  branch: BranchRow,
  header: ReceiptHeader,
  lines: readonly ReceiptLineRow[],
  now: Date,
): Promise<{ issues: GoodsReceiptIssue[]; bonusDilutes: boolean }> {
  const productIds = [...new Set(lines.map((line) => line.productId))];
  const [settings, lastCosts, prices, order, orderLines, alreadyReceived] = await Promise.all([
    readSettings(db, branch.id),
    findLastLotCosts(db, branch.id, productIds),
    findCurrentUnitPrices(db, productIds),
    header.purchaseOrder ? findOrderHeader(db, branch.id, header.purchaseOrder.id) : undefined,
    header.purchaseOrder ? findOrderLinesForReceiving(db, header.purchaseOrder.id) : [],
    header.supplierInvoiceNo
      ? invoiceReceived(db, header.supplier.id, header.supplierInvoiceNo, header.id)
      : Promise.resolve(false),
  ]);
  const pricesByProduct = new Map<string, { factor: number; price: string }[]>();
  for (const price of prices)
    pricesByProduct.set(price.productId, [...(pricesByProduct.get(price.productId) ?? []), price]);
  const bonusDilutes = settings['purchasing.bonus_dilutes_cost'];
  const issues = checkReceipt(
    {
      supplierActive: header.supplier.isActive,
      supplierInvoiceNo: header.supplierInvoiceNo,
      invoiceDate: header.invoiceDate,
      invoiceAlreadyReceived: alreadyReceived,
      orderStatus: order?.status ?? null,
      lines: lines.map((line) => ({
        ...line,
        purchasable: line.productActive && line.unitActive && line.unitPurchasable,
      })),
    },
    {
      today: businessDate(now, branch.timeZone),
      nearExpiryDays: settings['expiry.near_expiry_days'][0] as number,
      costChangeWarnPercent: settings['purchasing.cost_change_warn_percent'],
      bonusDilutes,
      lastCosts,
      prices: pricesByProduct,
      orderLinesRemaining: new Map(
        orderLines.map((line) => [line.id, Math.max(0, line.quantity * line.factor - line.receivedBaseQty)]),
      ),
    },
  );
  return { issues, bonusDilutes };
}

/** Use case: one receipt of the signed-in branch; a draft with what posting would say about it. */
export async function getGoodsReceipt(
  db: Queryable,
  branchId: string,
  receiptId: string,
  now = new Date(),
): Promise<GoodsReceipt> {
  const header = await receiptOrFail(db, branchId, receiptId);
  const lines = await findReceiptLines(db, receiptId);
  const branch = await branchOf(db, branchId);
  const { issues, bonusDilutes } =
    header.status === 'draft'
      ? await issuesOf(db, branch, header, lines, now)
      : { issues: [], bonusDilutes: (await readSettings(db, branchId))['purchasing.bonus_dilutes_cost'] };
  // A posted line's cost is its lot's: one lot unless the bonus was kept apart. A draft's is what posting would make.
  const dilutes = (line: ReceiptLineRow) => (line.lotId !== null ? line.bonusLotId === null : bonusDilutes);
  return {
    id: header.id,
    number: header.number,
    status: header.status,
    supplier: { id: header.supplier.id, code: header.supplier.code, name: header.supplier.name },
    purchaseOrder: header.purchaseOrder,
    supplierInvoiceNo: header.supplierInvoiceNo,
    invoiceDate: header.invoiceDate,
    postedDate: header.postedDate,
    total: receiptTotal(lines).toFixed(2),
    createdAt: header.createdAt,
    invoiceTaxAmount: header.invoiceTaxAmount,
    invoiceTotal: receiptTotal(lines).plus(Money.of(header.invoiceTaxAmount)).toFixed(2),
    notes: header.notes,
    cancelReason: header.cancelReason,
    lines: lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      purchaseOrderLineId: line.purchaseOrderLineId,
      productId: line.productId,
      internalCode: line.internalCode,
      brandName: line.brandName,
      productUnitId: line.productUnitId,
      unitNameEn: line.unitNameEn,
      unitNameAm: line.unitNameAm,
      factor: line.factor,
      batchNo: line.batchNo,
      mfgDate: line.mfgDate,
      expiryDate: line.expiryDate,
      expiryPrecision: line.expiryPrecision,
      paidQty: line.paidQty,
      bonusQty: line.bonusQty,
      unitCost: line.unitCost,
      lineTotal: line.lineTotal,
      baseUnitCost: (plannedLots({ ...line, bonusDilutes: dilutes(line) })[0] as PlannedLot).baseUnitCost,
      location: line.location,
      lotId: line.lotId,
      bonusLotId: line.bonusLotId,
    })),
    issues,
    postedAt: header.postedAt,
    postedBy: header.postedBy,
    cancelledAt: header.cancelledAt,
  };
}

/** Use case: the branch's receipts, newest first. */
export async function listGoodsReceipts(
  db: Queryable,
  branchId: string,
  query: GoodsReceiptQuery,
): Promise<GoodsReceiptListResponse> {
  return findReceipts(db, branchId, query);
}

/** Use case: start a draft. It takes its number now, from the branch's GRN series. */
export async function createGoodsReceipt(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  input: CreateGoodsReceiptRequest,
  now = new Date(),
): Promise<GoodsReceipt> {
  const id = await withTransaction(db, async (tx) => {
    const branch = await branchOf(tx, branchId);
    await checkReferences(tx, branchId, input);
    const date = businessDate(now, branch.timeZone);
    const { number } = await nextDocumentNumber(tx, { branch, docType: 'GRN', businessDate: date });
    const receiptId = await insertReceipt(tx, { ...input, number, branchId, userId: actor.userId });
    await replaceReceiptLines(tx, receiptId, newLines(input));
    await recordAuditEvent(tx, {
      actor,
      action: 'goods_receipt.created',
      entityId: receiptId,
      data: { number, supplierId: input.supplierId, purchaseOrderId: input.purchaseOrderId, lines: input.lines.length },
    });
    return receiptId;
  });
  return getGoodsReceipt(db, branchId, id, now);
}

/** Use case: change a draft: its supplier, order, invoice, notes and all its lines. */
export async function updateGoodsReceipt(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  receiptId: string,
  input: UpdateGoodsReceiptRequest,
  now = new Date(),
): Promise<GoodsReceipt> {
  await withTransaction(db, async (tx) => {
    const receipt = await receiptOrFail(tx, branchId, receiptId, true);
    assertCanReceipt('edit', receipt.status);
    await checkReferences(tx, branchId, input);
    await updateReceiptHeader(tx, receiptId, input);
    await replaceReceiptLines(tx, receiptId, newLines(input));
    await recordAuditEvent(tx, {
      actor,
      action: 'goods_receipt.updated',
      entityId: receiptId,
      data: {
        number: receipt.number,
        supplierId: input.supplierId,
        purchaseOrderId: input.purchaseOrderId,
        lines: input.lines.length,
      },
    });
  });
  return getGoodsReceipt(db, branchId, receiptId, now);
}

const isInvoiceTaken = (error: unknown) => {
  const { code, constraint } = error as { code?: string; constraint?: string };
  return code === '23505' && constraint === 'goods_receipt_invoice_once';
};

/**
 * Use case: post a draft (Phase 1 §5.1), in one transaction: each line becomes a lot of its batch (created if new)
 * and a movement into its location; the order received against counts the paid units and moves on; the receipt
 * never changes again. Errors stop it; warnings need `confirmWarnings`.
 */
export async function postGoodsReceipt(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  receiptId: string,
  input: PostGoodsReceiptRequest,
  now = new Date(),
): Promise<GoodsReceipt> {
  try {
    await withTransaction(db, async (tx) => {
      const receipt = await receiptOrFail(tx, branchId, receiptId, true);
      assertCanReceipt('post', receipt.status);
      // The order first: two receipts against it are posted one after the other.
      const order = receipt.purchaseOrder ? await findOrderHeader(tx, branchId, receipt.purchaseOrder.id, true) : null;
      const branch = await branchOf(tx, branchId);
      const lines = await findReceiptLines(tx, receiptId);
      const { issues, bonusDilutes } = await issuesOf(tx, branch, receipt, lines, now);
      if (hasErrors(issues)) {
        throw new AppError('GOODS_RECEIPT_NOT_VALID', 'The receipt has errors, so nothing was posted', { issues });
      }
      if (hasWarnings(issues) && !input.confirmWarnings) {
        throw new AppError('GOODS_RECEIPT_WARNINGS', 'Confirm the warnings to post the receipt', { issues });
      }
      const date = await postingDate(tx, branch, now);

      const lineLots = lines.map((line) => ({ line, lots: plannedLots({ ...line, bonusDilutes }) }));
      const stock: ReceiptLine[] = lineLots.flatMap(({ line, lots }) =>
        lots.map((lot) => ({
          productId: line.productId,
          batchNo: line.batchNo,
          expiry: { date: line.expiryDate, precision: line.expiryPrecision },
          mfgDate: line.mfgDate,
          locationId: line.location.id,
          baseQuantity: lot.baseQuantity,
          unitCost: lot.baseUnitCost,
          docLineId: line.id,
        })),
      );
      const lotIds = await receiveStock(tx, {
        branchId,
        businessDate: date,
        docType: 'GRN',
        docId: receiptId,
        source: 'receipt',
        movementType: 'receipt',
        userId: actor.userId,
        lines: stock,
      });
      let next = 0;
      await setLineLots(
        tx,
        lineLots.map(({ line, lots }) => {
          const ids = lots.map(() => lotIds[next++] as string);
          return { lineId: line.id, lotId: ids[0] as string, bonusLotId: ids[1] ?? null };
        }),
      );

      if (order) {
        assertCan('receive', order.status);
        const received = new Map<string, number>();
        for (const line of lines) {
          if (line.purchaseOrderLineId === null) continue;
          const base = line.paidQty * line.factor;
          received.set(line.purchaseOrderLineId, (received.get(line.purchaseOrderLineId) ?? 0) + base);
        }
        await addReceivedQuantities(tx, received);
        const status = statusAfterReceiving(await findOrderLinesForReceiving(tx, order.id));
        await setReceivingStatus(tx, order.id, status);
        await recordAuditEvent(tx, {
          actor,
          action: 'purchase_order.received',
          entityId: order.id,
          data: { number: order.number, from: order.status, to: status, goodsReceipt: receipt.number },
        });
      }

      // What the supplier is now owed: posting is where a delivery becomes payable (Phase 1 §5.1).
      await recordSupplierInvoice(tx, actor, {
        branchId,
        supplierId: receipt.supplier.id,
        goodsReceiptId: receiptId,
        goodsReceiptNumber: receipt.number,
        invoiceNo: receipt.supplierInvoiceNo as string,
        invoiceDate: receipt.invoiceDate as string,
        subtotal: receiptTotal(lines).toFixed(2),
        taxAmount: receipt.invoiceTaxAmount,
      });
      await markPosted(tx, receiptId, { businessDate: date, userId: actor.userId });
      await recordAuditEvent(tx, {
        actor,
        action: 'goods_receipt.posted',
        entityId: receiptId,
        data: {
          number: receipt.number,
          supplierId: receipt.supplier.id,
          supplierInvoiceNo: receipt.supplierInvoiceNo,
          purchaseOrder: receipt.purchaseOrder?.number ?? null,
          lines: lines.length,
          baseUnits: stock.reduce((total, line) => total + line.baseQuantity, 0),
          total: receiptTotal(lines).toFixed(2),
          invoiceTaxAmount: receipt.invoiceTaxAmount,
          warnings: issues.map(({ lineNo, code }) => ({ lineNo, code })),
        },
      });
    });
  } catch (error) {
    if (!isInvoiceTaken(error)) throw error;
    // Another receipt with the same invoice was posted at the same moment.
    throw new AppError('GOODS_RECEIPT_NOT_VALID', 'The receipt has errors, so nothing was posted', {
      issues: [
        {
          lineNo: null,
          field: 'supplierInvoiceNo',
          severity: 'error',
          code: 'invoice_already_received',
          message: "This supplier's invoice was already received on another receipt",
        },
      ],
    });
  }
  return getGoodsReceipt(db, branchId, receiptId, now);
}

/** Use case: cancel a draft, saying why. A posted receipt is corrected by another document, never cancelled. */
export async function cancelGoodsReceipt(
  db: Queryable,
  actor: AuditActor,
  branchId: string,
  receiptId: string,
  input: CancelGoodsReceiptRequest,
): Promise<GoodsReceipt> {
  await withTransaction(db, async (tx) => {
    const receipt = await receiptOrFail(tx, branchId, receiptId, true);
    assertCanReceipt('cancel', receipt.status);
    await markCancelled(tx, receiptId, input.reason);
    await recordAuditEvent(tx, {
      actor,
      action: 'goods_receipt.cancelled',
      entityId: receiptId,
      data: { number: receipt.number, reason: input.reason },
    });
  });
  return getGoodsReceipt(db, branchId, receiptId);
}
