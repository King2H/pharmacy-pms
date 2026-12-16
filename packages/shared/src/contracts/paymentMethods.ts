import { z } from 'zod';

/**
 * Payment methods (#85, FR-FIN-1): data, not code. The counter offers the active ones in their order. Only `cash`
 * goes into the drawer, and `credit` is owed by a credit customer; the rest is money received elsewhere, with a
 * reference (the transaction id) where the method requires one. There is one cash method, always active, and at
 * most one credit method. Code and kind never change. Reading needs pos.sell, finance.manage or reports.all;
 * changing needs finance.manage.
 */

export const PAYMENT_METHOD_KINDS = ['cash', 'mobile_money', 'bank_transfer', 'card', 'cheque', 'credit'] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];
/** Kinds there is only one method of. */
export const SINGLE_PAYMENT_METHOD_KINDS: readonly PaymentMethodKind[] = ['cash', 'credit'];
/** Kinds whose payments never carry a reference. */
export const UNREFERENCED_PAYMENT_METHOD_KINDS: readonly PaymentMethodKind[] = ['cash', 'credit'];
export const PAYMENT_METHOD_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

export const PaymentMethodSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string().nullable(),
    kind: z.enum(PAYMENT_METHOD_KINDS),
    requiresReference: z.boolean(),
    sortOrder: z.number().int(),
    isActive: z.boolean(),
  })
  .meta({ id: 'PaymentMethod' });

/** `GET /payment-methods`: in counter order. */
export const PaymentMethodQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the name (either language) or code.' }),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
});

export const PaymentMethodListResponseSchema = z
  .object({ paymentMethods: z.array(PaymentMethodSchema) })
  .meta({ id: 'PaymentMethodList' });

const nameAm = z
  .string()
  .trim()
  .max(60)
  .transform((value) => (value === '' ? null : value))
  .nullable();

const methodFields = {
  nameEn: z.string().trim().min(1).max(60),
  nameAm,
  requiresReference: z.boolean(),
  sortOrder: z.number().int().min(0).max(999),
};

/**
 * A payment reference as it is compared (#122): without case or spacing, so `abc 123` and `ABC123` are one
 * transaction id. The database computes the same (`payment_reference_key`).
 */
export const paymentReferenceKey = (reference: string) => reference.replace(/\s/g, '').toUpperCase();

const noReferenceFor = (body: { kind?: PaymentMethodKind; requiresReference?: boolean }) =>
  !(body.kind && UNREFERENCED_PAYMENT_METHOD_KINDS.includes(body.kind) && body.requiresReference);

/** A new payment method. Cash and credit already exist; there is only one of each. */
export const CreatePaymentMethodRequestSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(PAYMENT_METHOD_CODE_PATTERN, 'Capital letters, digits, - and _, 2 to 20 characters'),
    nameEn: methodFields.nameEn,
    nameAm: nameAm.optional().default(null),
    kind: z.enum(PAYMENT_METHOD_KINDS),
    requiresReference: z.boolean().optional().meta({
      description:
        'Omitted: required for every kind but cash and credit (a card needs its approval code or RRN, #122).',
    }),
    sortOrder: methodFields.sortOrder.default(100),
  })
  .transform((body) => ({
    ...body,
    requiresReference: body.requiresReference ?? !UNREFERENCED_PAYMENT_METHOD_KINDS.includes(body.kind),
  }))
  .refine(noReferenceFor, { path: ['requiresReference'], message: 'Cash and credit payments take no reference' });

/** Code and kind are fixed; a method is switched off, never deleted. */
export const UpdatePaymentMethodRequestSchema = z
  .object({ ...methodFields, isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
export type PaymentMethodQuery = z.output<typeof PaymentMethodQuerySchema>;
export type PaymentMethodListResponse = z.infer<typeof PaymentMethodListResponseSchema>;
export type CreatePaymentMethodRequest = z.output<typeof CreatePaymentMethodRequestSchema>;
export type UpdatePaymentMethodRequest = z.output<typeof UpdatePaymentMethodRequestSchema>;
