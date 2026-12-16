import { z } from 'zod';

/**
 * Generics and products (#38, FR-PRD-1, FR-PRD-2, FR-PRD-8). A product's reference attributes are chosen from
 * the lists of contracts/catalogue.ts; the API answers them with their codes and names, so every signed-in user
 * can show a product without reading the lists.
 */

const text = (max: number) => z.string().trim().min(1).max(max);
/** An optional text field: empty means none. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

// ── Generics ─────────────────────────────────────────────────────────────────

export const ATC_CODE_PATTERN = /^[A-Z]\d{2}([A-Z]([A-Z](\d{2})?)?)?$/;

export const GenericSchema = z
  .object({
    id: z.uuid(),
    innName: z.string(),
    atcCode: z.string().nullable(),
    notes: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Generic' });

export const GenericListResponseSchema = z.array(GenericSchema).meta({ id: 'GenericList' });

const genericFields = {
  innName: text(200),
  atcCode: z
    .string()
    .trim()
    .transform((value) => (value === '' ? null : value.toUpperCase()))
    .pipe(z.string().regex(ATC_CODE_PATTERN, 'An ATC code, e.g. J01CA04').nullable())
    .nullable(),
  notes: optionalText(2000),
};

export const CreateGenericRequestSchema = z.object({
  innName: genericFields.innName,
  atcCode: genericFields.atcCode.optional().default(null),
  notes: genericFields.notes.optional().default(null),
});

export const UpdateGenericRequestSchema = z
  .object({ ...genericFields, isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

// ── Products ─────────────────────────────────────────────────────────────────

export const PRODUCT_CLASSES = ['otc', 'rx', 'controlled'] as const;
/** The schedules of controlled medicines (R4: to be validated with a pharmacist). */
export const CONTROLLED_SCHEDULES = ['narcotic', 'psychotropic', 'precursor'] as const;
/** ADR-0013: what VAT applies to a product's sales under the VAT regime. */
export const TAX_CATEGORIES = ['standard', 'exempt', 'zero_rated'] as const;
export const STRENGTH_UNITS = [
  'mcg',
  'mg',
  'g',
  'IU',
  'mL',
  '%',
  'mg/mL',
  'mg/5mL',
  'mcg/mL',
  'IU/mL',
  'mcg/dose',
  'mmol',
] as const;

export const ProductClassSchema = z.enum(PRODUCT_CLASSES);
export const ControlledScheduleSchema = z.enum(CONTROLLED_SCHEDULES);
export const TaxCategorySchema = z.enum(TAX_CATEGORIES);
export const StrengthUnitSchema = z.enum(STRENGTH_UNITS);

export const PRODUCT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

/** A decimal strength, as text so it is never rounded through a float: up to 10 digits and 4 decimals. */
const strengthValue = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,4})?$/, 'A number, up to 4 decimals')
  .refine((value) => Number(value) > 0, 'More than zero');

/** The product's reference attributes, by field: the kind of list each one is chosen from. */
export const PRODUCT_REFERENCE_FIELDS = {
  dosageFormId: 'dosage-forms',
  routeId: 'routes',
  categoryId: 'categories',
  therapeuticClassId: 'therapeutic-classes',
  manufacturerId: 'manufacturers',
  countryId: 'countries',
  storageConditionId: 'storage-conditions',
} as const;

export type ProductReferenceField = keyof typeof PRODUCT_REFERENCE_FIELDS;

const ReferenceSummarySchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });

export const ProductSchema = z
  .object({
    id: z.uuid(),
    internalCode: z.string(),
    brandName: z.string(),
    generic: z.object({ id: z.uuid(), innName: z.string() }).nullable(),
    strengthValue: z.string().nullable().meta({ description: 'Decimal, e.g. "500" or "0.5".' }),
    strengthUnit: StrengthUnitSchema.nullable(),
    strengthText: z.string().nullable().meta({ description: "A combination product's strengths." }),
    dosageForm: ReferenceSummarySchema.nullable(),
    route: ReferenceSummarySchema.nullable(),
    category: ReferenceSummarySchema,
    therapeuticClass: ReferenceSummarySchema.nullable(),
    manufacturer: ReferenceSummarySchema.nullable(),
    country: ReferenceSummarySchema.nullable(),
    storageCondition: ReferenceSummarySchema.nullable(),
    productClass: ProductClassSchema,
    controlledSchedule: ControlledScheduleSchema.nullable(),
    taxCategory: TaxCategorySchema.meta({ description: 'The category in force today (#129).' }),
    efdaRegNo: z.string().nullable(),
    isActive: z.boolean(),
  })
  .meta({ id: 'Product' });

/** `GET /products`: filtered, by brand name, a page at a time. */
export const ProductQuerySchema = z.object({
  search: z.string().trim().max(100).optional().meta({
    description:
      'Words, each found in part of the brand, generic, internal code, EFDA number or strength (Ethiopic homophones alike); or a whole barcode.',
  }),
  categoryId: z.uuid().optional(),
  productClass: ProductClassSchema.optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const ExactMatchSchema = z
  .object({
    productId: z.uuid(),
    unitId: z.uuid().nullable().meta({ description: 'The unit the barcode belongs to.' }),
    by: z.enum(['barcode', 'code']),
  })
  .meta({
    id: 'ProductExactMatch',
    description: 'The product a whole barcode or internal code names: a scan opens it.',
  });

export const ProductListResponseSchema = z
  .object({ products: z.array(ProductSchema), total: z.number().int(), exactMatch: ExactMatchSchema.nullable() })
  .meta({ id: 'ProductList' });

const productFields = {
  internalCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PRODUCT_CODE_PATTERN, 'Capital letters, digits and -, 2 to 20 characters'),
  brandName: text(200),
  genericId: z.uuid().nullable(),
  strengthValue: strengthValue.nullable(),
  strengthUnit: StrengthUnitSchema.nullable(),
  strengthText: optionalText(200),
  dosageFormId: z.uuid().nullable(),
  routeId: z.uuid().nullable(),
  categoryId: z.uuid(),
  therapeuticClassId: z.uuid().nullable(),
  manufacturerId: z.uuid().nullable(),
  countryId: z.uuid().nullable(),
  storageConditionId: z.uuid().nullable(),
  productClass: ProductClassSchema,
  controlledSchedule: ControlledScheduleSchema.nullable(),
  taxCategory: TaxCategorySchema,
  efdaRegNo: optionalText(60),
};

/** The rules between a product's fields, each named so a client can say it in its own language. */
export const PRODUCT_RULES = [
  'strength_needs_unit',
  'single_or_combination',
  'schedule_required',
  'schedule_not_allowed',
] as const;
export type ProductRule = (typeof PRODUCT_RULES)[number];

/** The rules between fields; for an update they are checked again on the product as it would be stored. */
export function productRuleIssues(product: {
  strengthValue: string | null;
  strengthUnit: string | null;
  strengthText: string | null;
  productClass: string;
  controlledSchedule: string | null;
}): { path: string[]; rule: ProductRule; message: string }[] {
  const issues: { path: string[]; rule: ProductRule; message: string }[] = [];
  if ((product.strengthValue === null) !== (product.strengthUnit === null)) {
    issues.push({
      path: [product.strengthValue === null ? 'strengthValue' : 'strengthUnit'],
      rule: 'strength_needs_unit',
      message: 'Give the strength with its unit',
    });
  }
  if (product.strengthValue !== null && product.strengthText !== null) {
    issues.push({
      path: ['strengthText'],
      rule: 'single_or_combination',
      message: 'Give a single strength or a combination, not both',
    });
  }
  if (product.productClass === 'controlled' && product.controlledSchedule === null) {
    issues.push({
      path: ['controlledSchedule'],
      rule: 'schedule_required',
      message: 'A controlled medicine needs its schedule',
    });
  }
  if (product.productClass !== 'controlled' && product.controlledSchedule !== null) {
    issues.push({
      path: ['controlledSchedule'],
      rule: 'schedule_not_allowed',
      message: 'Only a controlled medicine has a schedule',
    });
  }
  return issues;
}

export const CreateProductRequestSchema = z
  .object({
    internalCode: productFields.internalCode
      .optional()
      .meta({ description: 'Left out: the next free P000001-style code.' }),
    brandName: productFields.brandName,
    genericId: productFields.genericId.default(null),
    strengthValue: productFields.strengthValue.default(null),
    strengthUnit: productFields.strengthUnit.default(null),
    strengthText: productFields.strengthText.default(null),
    dosageFormId: productFields.dosageFormId.default(null),
    routeId: productFields.routeId.default(null),
    categoryId: productFields.categoryId,
    therapeuticClassId: productFields.therapeuticClassId.default(null),
    manufacturerId: productFields.manufacturerId.default(null),
    countryId: productFields.countryId.default(null),
    storageConditionId: productFields.storageConditionId.default(null),
    productClass: productFields.productClass,
    controlledSchedule: productFields.controlledSchedule.default(null),
    taxCategory: productFields.taxCategory.default('standard'),
    efdaRegNo: productFields.efdaRegNo.default(null),
  })
  .superRefine((body, ctx) => {
    for (const issue of productRuleIssues(body))
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });

/**
 * The internal code is fixed once created; products are deactivated, never deleted. The tax category changes from a
 * date (`POST /products/:id/tax-categories`, #129), never here.
 */
export const UpdateProductRequestSchema = z
  .object({ ...productFields, isActive: z.boolean() })
  .omit({ internalCode: true, taxCategory: true })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export type Generic = z.infer<typeof GenericSchema>;
export type CreateGenericRequest = z.output<typeof CreateGenericRequestSchema>;
export type UpdateGenericRequest = z.output<typeof UpdateGenericRequestSchema>;
export type ProductClass = z.infer<typeof ProductClassSchema>;
export type ControlledSchedule = z.infer<typeof ControlledScheduleSchema>;
export type TaxCategory = z.infer<typeof TaxCategorySchema>;
export type StrengthUnit = z.infer<typeof StrengthUnitSchema>;
export type Product = z.infer<typeof ProductSchema>;
export type ProductQuery = z.output<typeof ProductQuerySchema>;
export type ProductListResponse = z.infer<typeof ProductListResponseSchema>;
export type CreateProductRequest = z.output<typeof CreateProductRequestSchema>;
export type UpdateProductRequest = z.output<typeof UpdateProductRequestSchema>;
