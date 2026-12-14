import { z } from 'zod';

/**
 * Catalogue reference lists (#37, FR-PRD-2): what a product's dosage form, route, category, therapeutic class,
 * manufacturer, country of origin and storage condition are chosen from. Each kind is addressed by its URL
 * segment; its code rule matches the database check (migration 0006).
 */
const SLUG = { pattern: /^[a-z][a-z0-9_]{1,39}$/, hint: 'Lower-case letters, digits and _, starting with a letter' };

export const REFERENCE_KINDS = {
  'dosage-forms': { table: 'dosage_form', code: SLUG },
  routes: { table: 'administration_route', code: SLUG },
  categories: { table: 'product_category', code: SLUG },
  'therapeutic-classes': {
    table: 'therapeutic_class',
    code: { pattern: /^[A-Z][A-Z0-9]{0,6}$/, hint: 'An ATC code: a capital letter, then up to 6 capitals or digits' },
  },
  manufacturers: { table: 'manufacturer', code: SLUG },
  countries: {
    table: 'country',
    code: { pattern: /^[A-Z]{2}$/, hint: 'The two-letter ISO country code, in capitals' },
  },
  'storage-conditions': { table: 'storage_condition', code: SLUG },
} as const;

export type ReferenceKind = keyof typeof REFERENCE_KINDS;

export const REFERENCE_KIND_CODES = Object.keys(REFERENCE_KINDS) as ReferenceKind[];

export const ReferenceKindSchema = z.enum(REFERENCE_KIND_CODES);

export const ReferenceKindParamsSchema = z.object({ kind: ReferenceKindSchema });

export const ReferenceEntryParamsSchema = z.object({ kind: ReferenceKindSchema, id: z.uuid() });

const name = z.string().trim().min(1).max(120);

export const ReferenceEntrySchema = z
  .object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string(), isActive: z.boolean() })
  .meta({ id: 'ReferenceEntry' });

/**
 * `GET /reference/:kind` and `GET /generics` (#96): every entry for the list screens, or, with a search and a limit,
 * the few a picker offers as the user types. A list of records is never offered whole in a dropdown.
 */
export const PickListQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the name or code, with Ethiopic homophones alike.' }),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .meta({ description: 'At most this many, best match first. Without it, every match.' }),
});

export const ReferenceEntryListResponseSchema = z.array(ReferenceEntrySchema).meta({ id: 'ReferenceEntryList' });

/** The code's rule depends on the kind; the API also checks it against REFERENCE_KINDS[kind].code. */
export const CreateReferenceEntryRequestSchema = z.object({
  code: z.string().trim().min(1).max(40),
  nameEn: name,
  nameAm: name,
});

/** The code is fixed once created; entries are deactivated, never deleted. */
export const UpdateReferenceEntryRequestSchema = z
  .object({ nameEn: name, nameAm: name, isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export type PickListQuery = z.output<typeof PickListQuerySchema>;
export type ReferenceEntry = z.infer<typeof ReferenceEntrySchema>;
export type CreateReferenceEntryRequest = z.infer<typeof CreateReferenceEntryRequestSchema>;
export type UpdateReferenceEntryRequest = z.infer<typeof UpdateReferenceEntryRequestSchema>;

/** The kind-specific code rule, or the hint to show when a code breaks it. */
export function referenceCodeProblem(kind: ReferenceKind, code: string): string | undefined {
  const rule = REFERENCE_KINDS[kind].code;
  return rule.pattern.test(code) ? undefined : rule.hint;
}
