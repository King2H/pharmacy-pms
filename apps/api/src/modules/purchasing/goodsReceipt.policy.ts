import {
  daysBetween,
  GOODS_RECEIPT_WARNINGS,
  Money,
  type GoodsReceiptIssue,
  type GoodsReceiptIssueCode,
  type GoodsReceiptStatus,
  type PurchaseOrderStatus,
} from '@pms/shared';
import { AppError } from '../../lib/errors.js';

/**
 * Goods receipts (#53, FR-PUR-3, Phase 1 §5.1): draft ──post──► posted, or draft ──cancel──► cancelled. Only a draft
 * changes. What posting checks is here, as pure functions; the service gathers what they need.
 */
export type GoodsReceiptAction = 'edit' | 'post' | 'cancel';

export function assertCanReceipt(action: GoodsReceiptAction, status: GoodsReceiptStatus): void {
  if (status !== 'draft') {
    const done = { edit: 'changed', post: 'posted', cancel: 'cancelled' }[action];
    throw new AppError('GOODS_RECEIPT_STATUS', `A ${status} goods receipt cannot be ${done}`, { status, action });
  }
}

/** paid quantity × cost of one paid unit, to 2 places: what the supplier invoices for the line. */
export const receiptLineTotal = (paidQty: number, unitCost: string): Money =>
  Money.of(unitCost).times(paidQty).round(2);

/** The receipt's invoiced total: its lines' totals. */
export const receiptTotal = (lines: readonly { paidQty: number; unitCost: string }[]): Money =>
  Money.sum(lines.map((line) => receiptLineTotal(line.paidQty, line.unitCost)));

export interface PlannedLot {
  baseQuantity: number;
  /** Per base unit, to 4 places. */
  baseUnitCost: string;
  bonus: boolean;
}

/**
 * The lots a line becomes (G11). Bonus dilutes the cost by default: one lot, the paid amount spread over every unit
 * received. Otherwise the paid units are a lot at the invoiced cost and the bonus a second lot at no cost.
 */
export function plannedLots(line: {
  paidQty: number;
  bonusQty: number;
  unitCost: string;
  factor: number;
  bonusDilutes: boolean;
}): PlannedLot[] {
  const paid = Money.of(line.unitCost).times(line.paidQty);
  if (line.bonusDilutes || line.bonusQty === 0) {
    const baseQuantity = (line.paidQty + line.bonusQty) * line.factor;
    return [{ baseQuantity, baseUnitCost: paid.dividedBy(baseQuantity).toFixed(4), bonus: false }];
  }
  const lots: PlannedLot[] = [];
  if (line.paidQty > 0) {
    lots.push({
      baseQuantity: line.paidQty * line.factor,
      baseUnitCost: Money.of(line.unitCost).dividedBy(line.factor).toFixed(4),
      bonus: false,
    });
  }
  lots.push({ baseQuantity: line.bonusQty * line.factor, baseUnitCost: '0.0000', bonus: true });
  return lots;
}

export interface ReceiptToCheck {
  supplierActive: boolean;
  supplierInvoiceNo: string | null;
  invoiceDate: string | null;
  /** Another posted receipt of the supplier has the same invoice number. */
  invoiceAlreadyReceived: boolean;
  /** The order received against, if any. */
  orderStatus: PurchaseOrderStatus | null;
  lines: readonly LineToCheck[];
}

export interface LineToCheck {
  lineNo: number;
  productId: string;
  factor: number;
  /** The product and unit are active and the unit is purchasable. */
  purchasable: boolean;
  locationActive: boolean;
  expiryDate: string;
  mfgDate: string | null;
  paidQty: number;
  bonusQty: number;
  unitCost: string;
  purchaseOrderLineId: string | null;
}

export interface CheckContext {
  today: string;
  /** The longest near-expiry threshold, in days. */
  nearExpiryDays: number;
  costChangeWarnPercent: number;
  bonusDilutes: boolean;
  /** Cost per base unit of the product's latest lot at the branch. */
  lastCosts: ReadonlyMap<string, string>;
  /** Current selling prices of the products' sellable units. */
  prices: ReadonlyMap<string, readonly { factor: number; price: string }[]>;
  /** Base units still to come on each order line received against. */
  orderLinesRemaining: ReadonlyMap<string, number>;
}

const MESSAGES: Record<GoodsReceiptIssueCode, string> = {
  invoice_required: "Enter the supplier's invoice number",
  invoice_date_required: 'Enter the invoice date',
  invoice_date_future: 'The invoice date is after today',
  invoice_already_received: "This supplier's invoice was already received on another receipt",
  supplier_inactive: 'The supplier is not active',
  order_not_open: 'The purchase order is no longer open for receiving',
  no_lines: 'A receipt needs at least one line',
  unit_not_purchasable: 'Not an active unit that can be purchased',
  location_inactive: 'The location is not active',
  expired: 'Expired: it cannot be received',
  made_after_expiry: 'The manufacturing date is not before the expiry',
  made_in_future: 'The manufacturing date is after today',
  expires_soon: 'Expires soon',
  cost_changed: 'The cost differs from the last cost',
  below_selling_price: 'A selling price is below the new cost',
  more_than_ordered: 'More than is still on the order',
  not_on_order: 'Not on the purchase order',
};

const WARNINGS = new Set(GOODS_RECEIPT_WARNINGS);

function issue(lineNo: number | null, field: string | null, code: GoodsReceiptIssueCode, message?: string) {
  return {
    lineNo,
    field,
    severity: WARNINGS.has(code) ? 'warning' : 'error',
    code,
    message: message ?? MESSAGES[code],
  } satisfies GoodsReceiptIssue;
}

/** Percentage by which `next` differs from `last`, to 1 place. */
export function percentChange(last: string, next: string): number {
  const before = Money.of(last);
  return Number(Money.of(next).minus(before).times(100).dividedBy(before.toFixed(4)).toFixed(1));
}

/** Everything posting would say about the receipt, the receipt's own issues first, then line by line. */
export function checkReceipt(receipt: ReceiptToCheck, context: CheckContext): GoodsReceiptIssue[] {
  const issues: GoodsReceiptIssue[] = [];
  if (!receipt.supplierActive) issues.push(issue(null, 'supplierId', 'supplier_inactive'));
  if (receipt.orderStatus !== null && !['sent', 'partially_received'].includes(receipt.orderStatus)) {
    issues.push(issue(null, 'purchaseOrderId', 'order_not_open'));
  }
  if (receipt.supplierInvoiceNo === null) issues.push(issue(null, 'supplierInvoiceNo', 'invoice_required'));
  else if (receipt.invoiceAlreadyReceived) issues.push(issue(null, 'supplierInvoiceNo', 'invoice_already_received'));
  if (receipt.invoiceDate === null) issues.push(issue(null, 'invoiceDate', 'invoice_date_required'));
  else if (receipt.invoiceDate > context.today) issues.push(issue(null, 'invoiceDate', 'invoice_date_future'));
  if (receipt.lines.length === 0) issues.push(issue(null, 'lines', 'no_lines'));

  const paidPerOrderLine = new Map<string, number>();
  for (const line of receipt.lines) {
    if (line.purchaseOrderLineId === null) continue;
    const base = line.paidQty * line.factor;
    paidPerOrderLine.set(line.purchaseOrderLineId, (paidPerOrderLine.get(line.purchaseOrderLineId) ?? 0) + base);
  }

  for (const line of receipt.lines) {
    const at = line.lineNo;
    if (!line.purchasable) issues.push(issue(at, 'productUnitId', 'unit_not_purchasable'));
    if (!line.locationActive) issues.push(issue(at, 'locationId', 'location_inactive'));
    if (line.expiryDate < context.today) issues.push(issue(at, 'expiry', 'expired'));
    else {
      const days = daysBetween(context.today, line.expiryDate);
      if (days <= context.nearExpiryDays) {
        issues.push(issue(at, 'expiry', 'expires_soon', `Expires in ${days} days (within ${context.nearExpiryDays})`));
      }
    }
    if (line.mfgDate !== null && line.mfgDate > context.today) issues.push(issue(at, 'mfgDate', 'made_in_future'));
    else if (line.mfgDate !== null && line.mfgDate >= line.expiryDate) {
      issues.push(issue(at, 'mfgDate', 'made_after_expiry'));
    }

    const [lot] = plannedLots({ ...line, bonusDilutes: context.bonusDilutes });
    const cost = lot?.bonus ? null : lot?.baseUnitCost;
    const last = context.lastCosts.get(line.productId);
    if (cost && last && Money.of(cost).isPositive()) {
      const change = percentChange(last, cost);
      if (Math.abs(change) > context.costChangeWarnPercent) {
        const sign = change > 0 ? '+' : '';
        issues.push(
          issue(at, 'unitCost', 'cost_changed', `${sign}${change}% against the last cost of ${last} per base unit`),
        );
      }
    }
    if (cost) {
      const below = (context.prices.get(line.productId) ?? []).filter((unit) =>
        Money.of(unit.price).lessThan(Money.of(cost).times(unit.factor)),
      );
      if (below.length > 0) issues.push(issue(at, 'unitCost', 'below_selling_price'));
    }

    if (receipt.orderStatus !== null && line.purchaseOrderLineId === null) {
      issues.push(issue(at, 'productUnitId', 'not_on_order'));
    }
  }

  for (const [orderLineId, paid] of paidPerOrderLine) {
    if (paid > (context.orderLinesRemaining.get(orderLineId) ?? 0)) {
      const first = receipt.lines.find((line) => line.purchaseOrderLineId === orderLineId) as LineToCheck;
      issues.push(issue(first.lineNo, 'paidQty', 'more_than_ordered'));
    }
  }
  return issues;
}

export const hasErrors = (issues: readonly GoodsReceiptIssue[]) => issues.some((i) => i.severity === 'error');
export const hasWarnings = (issues: readonly GoodsReceiptIssue[]) => issues.some((i) => i.severity === 'warning');
