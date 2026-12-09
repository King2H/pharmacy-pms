import { z } from 'zod';
import { barcodeProblem } from '../barcode.js';
import { MAX_QUANTITY } from '../quantity.js';

/**
 * Product units and barcodes (#39, FR-PRD-3, FR-PRD-4, ADR-0004). The base unit has factor 1; a pack unit holds
 * `factor` base units. A unit's factor is fixed once created.
 */

export const BARCODE_SOURCES = ['manufacturer', 'internal'] as const;

export const BarcodeSchema = z
  .object({ id: z.uuid(), barcode: z.string(), source: z.enum(BARCODE_SOURCES) })
  .meta({ id: 'Barcode' });

export const ProductUnitSchema = z
  .object({
    id: z.uuid(),
    nameEn: z.string(),
    nameAm: z.string().nullable(),
    factor: z.number().int().meta({ description: 'Base units in one of this unit; the base unit has 1.' }),
    isSellable: z.boolean(),
    isPurchasable: z.boolean(),
    isActive: z.boolean(),
    barcodes: z.array(BarcodeSchema),
  })
  .meta({ id: 'ProductUnit' });

export const ProductUnitListResponseSchema = z
  .array(ProductUnitSchema)
  .meta({ id: 'ProductUnitList', description: 'Largest unit first.' });

export const ProductUnitParamsSchema = z.object({ id: z.uuid(), unitId: z.uuid() });
export const ProductBarcodeParamsSchema = z.object({ id: z.uuid(), unitId: z.uuid(), barcodeId: z.uuid() });

const unitName = z.string().trim().min(1).max(40);
const optionalName = z
  .string()
  .trim()
  .max(40)
  .transform((value) => (value === '' ? null : value))
  .nullable();

export const CreateProductUnitRequestSchema = z.object({
  nameEn: unitName,
  nameAm: optionalName.default(null),
  factor: z.number().int().min(1).max(MAX_QUANTITY),
  isSellable: z.boolean().default(true),
  isPurchasable: z.boolean().default(true),
});

/** The factor is fixed; the base unit stays active. */
export const UpdateProductUnitRequestSchema = z
  .object({
    nameEn: unitName,
    nameAm: optionalName,
    isSellable: z.boolean(),
    isPurchasable: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

/** A scanned or typed barcode, or `generate` for the next internal one. */
export const AddBarcodeRequestSchema = z.union([
  z.object({
    barcode: z
      .string()
      .trim()
      .superRefine((code, ctx) => {
        const problem = barcodeProblem(code);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      }),
  }),
  z.object({ generate: z.literal(true) }),
]);

export type Barcode = z.infer<typeof BarcodeSchema>;
export type ProductUnit = z.infer<typeof ProductUnitSchema>;
export type CreateProductUnitRequest = z.output<typeof CreateProductUnitRequestSchema>;
export type UpdateProductUnitRequest = z.output<typeof UpdateProductUnitRequestSchema>;
export type AddBarcodeRequest = z.output<typeof AddBarcodeRequestSchema>;
