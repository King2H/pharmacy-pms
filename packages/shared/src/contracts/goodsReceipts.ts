import { z } from 'zod';
import { EXPIRY_PRECISIONS, parseExpiry } from '../expiry.js';
import { AMOUNT_PATTERN, UNIT_COST_PATTERN } from '../money.js';
import { MAX_QUANTITY } from '../quantity.js';
import { BATCH_NO_PATTERN } from './stock.js';

/**
 * Goods receipts (#53, FR-PUR-3): what arrived from a supplier, with or without a purchase order. A draft is
 * entered and checked; posting brings the stock in (lots and movements) and never changes afterwards.
 */

export const GOODS_RECEIPT_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export type GoodsReceiptStatus = (typeof GOODS_RECEIPT_STATUSES)[number];

export const MAX_GOODS_RECEIPT_LINES = 500;

/** What posting checks. Errors stop it; warnings need the receiver's confirmation (Phase 1 §5.1). */
export const GOODS_RECEIPT_ISSUE_CODES = [
  // the receipt
  'invoice_required',
  'invoice_date_required',
  'invoice_date_future',
  'invoice_already_received',
  'supplier_inactive',
  'order_not_open',
  'no_lines',
  // a line: errors
  'unit_not_purchasable',
  'location_inactive',
  'expired',
  'made_after_expiry',
  'made_in_future',
  // a line: warnings
  'expires_soon',
  'cost_changed',
  'below_selling_price',
  'more_than_ordered',
  'not_on_order',
] as const;
export type GoodsReceiptIssueCode = (typeof GOODS_RECEIPT_ISSUE_CODES)[number];

export const GOODS_RECEIPT_WARNINGS: readonly GoodsReceiptIssueCode[] = [
  'expires_soon',
  'cost_changed',
  'below_selling_price',
  'more_than_ordered',
  'not_on_order',
];

const costText = z
  .string()
  .trim()
  .regex(UNIT_COST_PATTERN, 'An amount in birr, up to 4 decimal places')
  .refine((value) => !value.startsWith('-'), 'Not below zero');

const quantity = z.number().int().min(0).max(MAX_QUANTITY);

export const GoodsReceiptLineInputSchema = z
  .object({
    purchaseOrderLineId: z.uuid().nullable().default(null).meta({ description: 'The order line it delivers.' }),
    productUnitId: z.uuid().meta({ description: 'The unit received (a box, a carton).' }),
    batchNo: z.string().trim().toUpperCase().regex(BATCH_NO_PATTERN, 'Letters, digits and / . _ - only, up to 40'),
    mfgDate: z.iso.date().nullable().default(null),
    expiry: z
      .string()
      .transform((text, ctx) => {
        const expiry = parseExpiry(text);
        if (!expiry) ctx.addIssue({ code: 'custom', message: 'A date (2027-03-15) or a month (03/2027)' });
        return expiry ?? z.NEVER;
      })
      .meta({ description: 'As printed: 2027-03-15, 15/03/2027, or a month, 03/2027 (its last day).' }),
    paidQty: quantity.meta({ description: 'Invoiced, in the unit received.' }),
    bonusQty: quantity.default(0).meta({ description: 'Free of charge, in the unit received (G11).' }),
    unitCost: costText.meta({ description: 'Invoiced cost of one paid unit.' }),
    locationId: z.uuid(),
  })
  .refine((line) => line.paidQty + line.bonusQty > 0, {
    message: 'Receive at least one, paid or bonus',
    path: ['paidQty'],
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .default(null);

function noRepeatedLines(
  receipt: { lines: { productUnitId: string; batchNo: string; expiry: { date: string }; locationId: string }[] },
  ctx: z.RefinementCtx,
) {
  const seen = new Set<string>();
  receipt.lines.forEach((line, index) => {
    const key = `${line.productUnitId}|${line.batchNo}|${line.expiry.date}|${line.locationId}`;
    if (seen.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['lines', index, 'batchNo'],
        message: 'The same unit, batch and location is on another line',
      });
    }
    seen.add(key);
  });
}

/** `POST /goods-receipts`: a new draft. Lines, the invoice number and date may come later. */
export const CreateGoodsReceiptRequestSchema = z
  .object({
    supplierId: z.uuid(),
    purchaseOrderId: z.uuid().nullable().default(null),
    supplierInvoiceNo: optionalText(40),
    invoiceDate: z.iso.date().nullable().default(null),
    invoiceTaxAmount: z
      .string()
      .trim()
      .regex(AMOUNT_PATTERN, 'An amount in birr, up to 2 decimal places')
      .refine((value) => !value.startsWith('-'), 'Not below zero')
      .default('0')
      .meta({ description: "VAT on the supplier's invoice, as printed on it; added to the total payable." }),
    notes: optionalText(2000),
    lines: z.array(GoodsReceiptLineInputSchema).max(MAX_GOODS_RECEIPT_LINES),
  })
  .superRefine(noRepeatedLines);

/** `PUT /goods-receipts/{id}`: a draft's header and all its lines, replaced as a whole. */
export const UpdateGoodsReceiptRequestSchema = CreateGoodsReceiptRequestSchema;

export const PostGoodsReceiptRequestSchema = z.object({
  confirmWarnings: z.boolean().default(false).meta({ description: 'The receiver has seen the warnings.' }),
});

export const CancelGoodsReceiptRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export const GoodsReceiptQuerySchema = z.object({
  status: z.enum([...GOODS_RECEIPT_STATUSES, 'all']).default('all'),
  supplierId: z.uuid().optional(),
  purchaseOrderId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const GoodsReceiptIssueSchema = z
  .object({
    lineNo: z.number().int().nullable().meta({ description: 'Null: the receipt itself.' }),
    field: z.string().nullable(),
    severity: z.enum(['error', 'warning']),
    code: z.enum(GOODS_RECEIPT_ISSUE_CODES),
    message: z.string(),
  })
  .meta({ id: 'GoodsReceiptIssue' });

export const GoodsReceiptLineSchema = z
  .object({
    id: z.uuid(),
    lineNo: z.number().int(),
    purchaseOrderLineId: z.uuid().nullable(),
    productId: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    productUnitId: z.uuid(),
    unitNameEn: z.string(),
    unitNameAm: z.string().nullable(),
    factor: z.number().int(),
    batchNo: z.string(),
    mfgDate: z.iso.date().nullable(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    paidQty: z.number().int(),
    bonusQty: z.number().int(),
    unitCost: z.string(),
    lineTotal: z.string(),
    baseUnitCost: z.string().meta({ description: 'Cost of one base unit of the lot, with bonus as the setting says.' }),
    location: z.object({ id: z.uuid(), nameEn: z.string(), nameAm: z.string() }),
    lotId: z.uuid().nullable(),
    bonusLotId: z.uuid().nullable(),
  })
  .meta({ id: 'GoodsReceiptLine' });

export const GoodsReceiptSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-GRN-2026-000001' }),
    status: z.enum(GOODS_RECEIPT_STATUSES),
    supplier: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    purchaseOrder: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    supplierInvoiceNo: z.string().nullable(),
    invoiceDate: z.iso.date().nullable(),
    postedDate: z.iso.date().nullable(),
    lines: z.number().int(),
    total: z.string(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'GoodsReceiptSummary' });

export const GoodsReceiptSchema = GoodsReceiptSummarySchema.omit({ lines: true })
  .extend({
    invoiceTaxAmount: z.string(),
    invoiceTotal: z.string().meta({ description: 'The total plus VAT: what the supplier is owed once posted.' }),
    notes: z.string().nullable(),
    cancelReason: z.string().nullable(),
    lines: z.array(GoodsReceiptLineSchema),
    issues: z.array(GoodsReceiptIssueSchema).meta({ description: 'What posting would say; empty once posted.' }),
    postedAt: z.iso.datetime({ offset: true }).nullable(),
    postedBy: z.string().nullable(),
    cancelledAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .meta({ id: 'GoodsReceipt' });

export const GoodsReceiptListResponseSchema = z
  .object({ receipts: z.array(GoodsReceiptSummarySchema), total: z.number().int() })
  .meta({ id: 'GoodsReceiptList' });

export type GoodsReceiptLineInput = z.output<typeof GoodsReceiptLineInputSchema>;
export type CreateGoodsReceiptRequest = z.output<typeof CreateGoodsReceiptRequestSchema>;
/** What a client sends: the expiry as printed, defaults left out. */
export type CreateGoodsReceiptBody = z.input<typeof CreateGoodsReceiptRequestSchema>;
export type UpdateGoodsReceiptRequest = z.output<typeof UpdateGoodsReceiptRequestSchema>;
export type PostGoodsReceiptRequest = z.output<typeof PostGoodsReceiptRequestSchema>;
export type CancelGoodsReceiptRequest = z.output<typeof CancelGoodsReceiptRequestSchema>;
export type GoodsReceiptQuery = z.output<typeof GoodsReceiptQuerySchema>;
export type GoodsReceiptIssue = z.infer<typeof GoodsReceiptIssueSchema>;
export type GoodsReceiptLine = z.infer<typeof GoodsReceiptLineSchema>;
export type GoodsReceiptSummary = z.infer<typeof GoodsReceiptSummarySchema>;
export type GoodsReceipt = z.infer<typeof GoodsReceiptSchema>;
export type GoodsReceiptListResponse = z.infer<typeof GoodsReceiptListResponseSchema>;
