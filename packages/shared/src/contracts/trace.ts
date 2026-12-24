import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { DocumentRefSchema } from './batches.js';
import { LOT_SOURCES } from './stock.js';

/**
 * Batch trace both ways (#140, FR-BAT-5, FR-RPT-7), read from the stock ledger (ADR-0016): forward, the sales that
 * took a batch at the signed-in branch and the patients they were dispensed to; backward, the batches a sale took and
 * the goods receipts and suppliers they came from. Neither is stored.
 */

const BatchRefSchema = z.object({
  id: z.uuid(),
  batchNo: z.string(),
  expiryDate: z.iso.date(),
  expiryPrecision: z.enum(EXPIRY_PRECISIONS),
});
const ProductRefSchema = z.object({ id: z.uuid(), internalCode: z.string(), brandName: z.string() });

export const BatchSaleSchema = z
  .object({
    sale: z.object({ id: z.uuid(), number: z.string() }),
    businessDate: z.iso.date(),
    given: z.number().int().meta({ description: 'Base units of the batch the sale took.' }),
    returned: z.number().int().meta({ description: 'Base units given back by a void or returns.' }),
    batchNos: z.array(z.string()).meta({
      description:
        "The batch numbers it went out under: a linked batch's, when it was sold before a correction (#167).",
    }),
    voided: z.boolean(),
    customer: z
      .object({ id: z.uuid(), code: z.string(), name: z.string(), phone: z.string().nullable() })
      .nullable()
      .meta({ description: 'The credit customer, if any.' }),
    prescription: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    patient: z
      .object({ id: z.uuid(), code: z.string(), fullName: z.string(), phone: z.string().nullable() })
      .nullable()
      .meta({
        description: 'Who it was dispensed to; null without a prescription, or for a reader without patients.view.',
      }),
  })
  .meta({ id: 'BatchSale' });
export type BatchSale = z.output<typeof BatchSaleSchema>;

/** `GET /batches/{id}/sales`: forward trace. */
export const BatchSalesSchema = z
  .object({
    batch: BatchRefSchema.extend({ product: ProductRefSchema }),
    linkedBatches: z.array(BatchRefSchema).meta({
      description:
        'Batches linked to this one by a batch correction (#167): the same stock under a mistyped or a corrected number.',
    }),
    sales: z.array(BatchSaleSchema).meta({
      description: 'Every sale at the branch that took the batch, or its stock under a linked batch, newest first.',
    }),
    totals: z.object({
      given: z.number().int(),
      returned: z.number().int(),
      net: z.number().int().meta({ description: 'Still with customers: given less returned.' }),
    }),
    patientsShown: z.boolean().meta({ description: 'Whether the reader may see who the patients are.' }),
  })
  .meta({ id: 'BatchSales' });
export type BatchSales = z.output<typeof BatchSalesSchema>;

const SupplierRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const BatchReceiptSchema = z
  .object({
    document: DocumentRefSchema,
    receivedOn: z.iso.date(),
    supplier: SupplierRefSchema,
    supplierInvoiceNo: z.string().nullable(),
  })
  .meta({ id: 'BatchReceipt' });

/** `GET /sales/{id}/trace`: backward trace. */
export const SaleTraceSchema = z
  .object({
    sale: z.object({ id: z.uuid(), number: z.string(), businessDate: z.iso.date() }),
    lines: z.array(
      z.object({
        lineNo: z.number().int(),
        product: ProductRefSchema,
        lots: z.array(
          z.object({
            lotId: z.uuid(),
            batch: BatchRefSchema,
            quantity: z.number().int().meta({ description: 'Base units the line took from the lot.' }),
            source: z.enum(LOT_SOURCES).meta({ description: 'How the lot came in.' }),
            document: DocumentRefSchema.meta({ description: 'The document that brought the lot in.' }),
            receipts: z
              .array(BatchReceiptSchema)
              .meta({ description: "The batch's goods receipts at the branch, with their suppliers, oldest first." }),
          }),
        ),
      }),
    ),
  })
  .meta({ id: 'SaleTrace' });
export type SaleTrace = z.output<typeof SaleTraceSchema>;
