import { z } from 'zod';
import { PAYABLE_DOCUMENT_STATUSES } from './payables.js';
import { QuarantineLineSchema, quarantineLines } from './quarantine.js';

/**
 * Returns to the supplier (#68, FR-PUR-5, FR-BAT-6): stock in Quarantine goes back to the supplier it came from,
 * posted when recorded as `supplier_return` movements at the lots' cost, and never changed. A lot received from
 * another supplier cannot go back to this one; opening and found stock (no receipt) can go to any.
 *
 * Asking for credit raises a supplier credit note on each invoice the lots were bought on, for the lots' cost plus
 * that invoice's VAT share, up to what is still open on it. What could not be credited (the invoice was already
 * paid, or the stock came with no invoice) is shown as still due from the supplier, to settle with them.
 */
export const SUPPLIER_RETURN_REASONS = [
  'expired',
  'near_expiry',
  'recalled',
  'damaged',
  'wrong_item',
  'other',
] as const;
export type SupplierReturnReason = (typeof SUPPLIER_RETURN_REASONS)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((text) => (text === '' ? null : text));

/** `GET /supplier-returns/returnable`: what in Quarantine may go back to this supplier. */
export const SupplierReturnableQuerySchema = z.object({ supplierId: z.uuid() });
export type SupplierReturnableQuery = z.output<typeof SupplierReturnableQuerySchema>;

/** `POST /supplier-returns`: posted at once. */
export const CreateSupplierReturnRequestSchema = z.object({
  supplierId: z.uuid(),
  reason: z.enum(SUPPLIER_RETURN_REASONS),
  note: optionalText(1000),
  supplierReference: optionalText(40).meta({ description: "The supplier's return or credit note number." }),
  requestCredit: z
    .boolean()
    .default(true)
    .meta({ description: 'Raise credit notes on the invoices the lots were bought on.' }),
  lines: quarantineLines,
});
export type CreateSupplierReturnRequest = z.output<typeof CreateSupplierReturnRequestSchema>;
export type CreateSupplierReturnBody = z.input<typeof CreateSupplierReturnRequestSchema>;

export const SupplierReturnQuerySchema = z.object({
  supplierId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type SupplierReturnQuery = z.output<typeof SupplierReturnQuerySchema>;

const money = (description: string) =>
  z
    .string()
    .nullable()
    .meta({ description: `${description}; null without costs.view.` });
const supplierRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const SupplierReturnSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-SUR-2026-000001' }),
    supplier: supplierRef,
    reason: z.enum(SUPPLIER_RETURN_REASONS),
    businessDate: z.iso.date(),
    lines: z.number().int(),
    quantity: z.number().int().meta({ description: 'Base units returned, every line.' }),
    value: money('At lot cost'),
    creditDue: money('What the supplier owes for the goods, with the VAT of the invoices they were bought on'),
    credited: money('Credit notes raised by the return and not voided'),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'SupplierReturnSummary' });
export type SupplierReturnSummary = z.output<typeof SupplierReturnSummarySchema>;

export const SupplierReturnLineSchema = QuarantineLineSchema.extend({
  goodsReceipt: z
    .object({ id: z.uuid(), number: z.string() })
    .nullable()
    .meta({ description: 'The receipt the lot came on; null for opening or found stock.' }),
}).meta({ id: 'SupplierReturnLine' });
export type SupplierReturnLine = z.output<typeof SupplierReturnLineSchema>;

export const SupplierReturnCreditNoteSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  invoiceNo: z.string(),
  amount: z.string(),
  taxAmount: z.string(),
  status: z.enum(PAYABLE_DOCUMENT_STATUSES),
});

export const SupplierReturnSchema = SupplierReturnSummarySchema.omit({ lines: true })
  .extend({
    note: z.string().nullable(),
    supplierReference: z.string().nullable(),
    requestCredit: z.boolean(),
    creditNotes: z.array(SupplierReturnCreditNoteSchema).meta({ description: 'Empty without costs.view.' }),
    lines: z.array(SupplierReturnLineSchema),
  })
  .meta({ id: 'SupplierReturn' });
export type SupplierReturn = z.output<typeof SupplierReturnSchema>;

export const SupplierReturnListResponseSchema = z
  .object({ returns: z.array(SupplierReturnSummarySchema), total: z.number().int() })
  .meta({ id: 'SupplierReturnList' });
export type SupplierReturnListResponse = z.output<typeof SupplierReturnListResponseSchema>;
