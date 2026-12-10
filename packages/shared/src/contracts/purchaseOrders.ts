import { z } from 'zod';
import { UNIT_COST_PATTERN } from '../money.js';
import { MAX_QUANTITY } from '../quantity.js';

/**
 * Purchase orders (#52, FR-PUR-2): what a branch asks a supplier for, in purchase units. A draft is edited freely;
 * sending fixes it. Goods receipts (#53) receive against it.
 */

export const PURCHASE_ORDER_STATUSES = ['draft', 'sent', 'partially_received', 'closed', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

/** Lines on one order; a pharmacy's largest orders are a few hundred lines. */
export const MAX_PURCHASE_ORDER_LINES = 500;

const costText = z
  .string()
  .trim()
  .regex(UNIT_COST_PATTERN, 'An amount in birr, up to 4 decimal places')
  .refine((value) => !value.startsWith('-'), 'Not below zero');

export const PurchaseOrderLineInputSchema = z.object({
  productUnitId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_QUANTITY).meta({ description: 'In the purchase unit.' }),
  estUnitCost: costText.nullable().default(null).meta({ description: 'Expected cost of one purchase unit.' }),
});

const orderFields = {
  supplierId: z.uuid(),
  expectedDate: z.iso.date().nullable().default(null),
  notes: z
    .string()
    .trim()
    .max(2000)
    .transform((value) => value || null)
    .nullable()
    .default(null),
  lines: z.array(PurchaseOrderLineInputSchema).max(MAX_PURCHASE_ORDER_LINES),
};

function noRepeatedUnits(order: { lines: { productUnitId: string }[] }, ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  order.lines.forEach((line, index) => {
    if (seen.has(line.productUnitId)) {
      ctx.addIssue({ code: 'custom', path: ['lines', index, 'productUnitId'], message: 'Already on the order' });
    }
    seen.add(line.productUnitId);
  });
}

/** `POST /purchase-orders`: a new draft; lines may come later. */
export const CreatePurchaseOrderRequestSchema = z.object(orderFields).superRefine(noRepeatedUnits);

/** `PUT /purchase-orders/{id}`: a draft's header and all its lines, replaced as a whole. */
export const UpdatePurchaseOrderRequestSchema = CreatePurchaseOrderRequestSchema;

export const CancelPurchaseOrderRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export const PurchaseOrderQuerySchema = z.object({
  status: z
    .enum([...PURCHASE_ORDER_STATUSES, 'open', 'all'])
    .default('open')
    .meta({
      description: 'open: draft, sent and partially received.',
    }),
  supplierId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const SupplierSummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  tin: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
});

export const PurchaseOrderLineSchema = z
  .object({
    id: z.uuid(),
    lineNo: z.number().int(),
    productId: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    productUnitId: z.uuid(),
    unitNameEn: z.string(),
    unitNameAm: z.string().nullable(),
    factor: z.number().int(),
    quantity: z.number().int(),
    estUnitCost: z.string().nullable(),
    estLineTotal: z.string().nullable().meta({ description: 'quantity × estUnitCost, to 2 places.' }),
    receivedBaseQty: z.number().int(),
  })
  .meta({ id: 'PurchaseOrderLine' });

export const PurchaseOrderSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-PO-2026-000001' }),
    status: z.enum(PURCHASE_ORDER_STATUSES),
    supplier: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    orderDate: z.iso.date(),
    expectedDate: z.iso.date().nullable(),
    lines: z.number().int(),
    estTotal: z.string().meta({ description: 'Sum of the lines with a cost, to 2 places.' }),
  })
  .meta({ id: 'PurchaseOrderSummary' });

export const PurchaseOrderSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    status: z.enum(PURCHASE_ORDER_STATUSES),
    branch: z.object({
      id: z.uuid(),
      code: z.string(),
      nameEn: z.string(),
      nameAm: z.string(),
      phone: z.string().nullable(),
      address: z.string().nullable(),
    }),
    buyer: z
      .object({ nameEn: z.string(), nameAm: z.string(), tin: z.string().nullable(), licenceNo: z.string().nullable() })
      .meta({ description: 'The pharmacy, as the printed order names it.' }),
    supplier: SupplierSummarySchema,
    orderDate: z.iso.date(),
    expectedDate: z.iso.date().nullable(),
    notes: z.string().nullable(),
    cancelReason: z.string().nullable(),
    lines: z.array(PurchaseOrderLineSchema),
    estTotal: z.string(),
    createdAt: z.iso.datetime({ offset: true }),
    sentAt: z.iso.datetime({ offset: true }).nullable(),
    closedAt: z.iso.datetime({ offset: true }).nullable(),
    cancelledAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .meta({ id: 'PurchaseOrder' });

export const PurchaseOrderListResponseSchema = z
  .object({ orders: z.array(PurchaseOrderSummarySchema), total: z.number().int() })
  .meta({ id: 'PurchaseOrderList' });

/** A line the reorder levels suggest: the product is below its reorder level at the branch. */
export const ReorderSuggestionSchema = z
  .object({
    productId: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    onHand: z.number().int().meta({ description: 'Base units at the branch.' }),
    onOrder: z.number().int().meta({ description: 'Base units on sent orders, not yet received.' }),
    reorderLevel: z.number().int(),
    productUnitId: z.uuid().meta({ description: 'The largest purchasable unit.' }),
    unitNameEn: z.string(),
    unitNameAm: z.string().nullable(),
    factor: z.number().int(),
    quantity: z.number().int().meta({ description: 'Suggested, in that unit.' }),
  })
  .meta({ id: 'ReorderSuggestion' });

export const ReorderSuggestionListSchema = z.array(ReorderSuggestionSchema).meta({ id: 'ReorderSuggestionList' });

export type PurchaseOrderLineInput = z.output<typeof PurchaseOrderLineInputSchema>;
export type CreatePurchaseOrderRequest = z.output<typeof CreatePurchaseOrderRequestSchema>;
export type UpdatePurchaseOrderRequest = z.output<typeof UpdatePurchaseOrderRequestSchema>;
export type CancelPurchaseOrderRequest = z.output<typeof CancelPurchaseOrderRequestSchema>;
export type PurchaseOrderQuery = z.output<typeof PurchaseOrderQuerySchema>;
export type PurchaseOrderLine = z.infer<typeof PurchaseOrderLineSchema>;
export type PurchaseOrderSummary = z.infer<typeof PurchaseOrderSummarySchema>;
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;
export type PurchaseOrderListResponse = z.infer<typeof PurchaseOrderListResponseSchema>;
export type ReorderSuggestion = z.infer<typeof ReorderSuggestionSchema>;
