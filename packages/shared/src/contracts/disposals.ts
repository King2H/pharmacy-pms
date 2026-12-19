import { z } from 'zod';
import { QuarantineLineSchema, quarantineLines } from './quarantine.js';

/**
 * Disposals (#68, FR-BAT-6, R5): stock destroyed under supervision, with how, who saw it and the authority's
 * reference. Taken from Quarantine only, posted when recorded as `disposal` movements at the lots' cost, and never
 * changed. Methods follow WHO's guidance on pharmaceutical waste; the procedure itself is the pharmacy's to
 * validate with the authority (compliance checklist R5).
 */
export const DISPOSAL_METHODS = [
  'incineration',
  'encapsulation',
  'inertization',
  'landfill',
  'sewer',
  'authority_collection',
  'other',
] as const;
export type DisposalMethod = (typeof DISPOSAL_METHODS)[number];

/** A disposal is witnessed by at least two people besides whoever records it. */
export const MIN_DISPOSAL_WITNESSES = 2;
export const MAX_DISPOSAL_WITNESSES = 6;

export const DisposalWitnessSchema = z.object({
  name: z.string().trim().min(2).max(120),
  role: z.string().trim().min(2).max(120).meta({ description: 'Pharmacist, owner, authority inspector…' }),
});
export type DisposalWitness = z.output<typeof DisposalWitnessSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((text) => (text === '' ? null : text));

/** `POST /disposals`: posted at once. */
export const CreateDisposalRequestSchema = z
  .object({
    method: z.enum(DISPOSAL_METHODS),
    methodNote: optionalText(500).meta({ description: 'How, when the method is `other`.' }),
    disposedOn: z.iso
      .date()
      .nullable()
      .default(null)
      .meta({ description: 'When it was destroyed; today if left out.' }),
    witnesses: z.array(DisposalWitnessSchema).min(MIN_DISPOSAL_WITNESSES).max(MAX_DISPOSAL_WITNESSES),
    authorityReference: optionalText(80).meta({ description: "The authority's letter or permit number." }),
    note: optionalText(1000),
    lines: quarantineLines,
  })
  .superRefine((disposal, ctx) => {
    if (disposal.method === 'other' && disposal.methodNote === null) {
      ctx.addIssue({ code: 'custom', path: ['methodNote'], message: 'Say how it was destroyed' });
    }
    const names = new Set<string>();
    disposal.witnesses.forEach((witness, index) => {
      const key = witness.name.toLocaleLowerCase();
      if (names.has(key)) {
        ctx.addIssue({ code: 'custom', path: ['witnesses', index, 'name'], message: 'Two different people' });
      }
      names.add(key);
    });
  });
export type CreateDisposalRequest = z.output<typeof CreateDisposalRequestSchema>;
export type CreateDisposalBody = z.input<typeof CreateDisposalRequestSchema>;

/** `GET /disposals`: newest first, in a period of disposal dates when one is given (#140). */
export const DisposalQuerySchema = z
  .object({
    from: z.iso.date().optional().meta({ description: 'First disposal date, inclusive.' }),
    to: z.iso.date().optional().meta({ description: 'Last disposal date, inclusive.' }),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    message: 'The period ends before it starts',
  });
export type DisposalQuery = z.output<typeof DisposalQuerySchema>;

const value = z.string().nullable().meta({ description: 'At lot cost; null without costs.view.' });

export const DisposalSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-DSP-2026-000001' }),
    method: z.enum(DISPOSAL_METHODS),
    disposedOn: z.iso.date(),
    authorityReference: z.string().nullable(),
    lines: z.number().int(),
    quantity: z.number().int().meta({ description: 'Base units destroyed, every line.' }),
    value,
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'DisposalSummary' });
export type DisposalSummary = z.output<typeof DisposalSummarySchema>;

export const DisposalSchema = DisposalSummarySchema.omit({ lines: true })
  .extend({
    businessDate: z.iso.date(),
    methodNote: z.string().nullable(),
    witnesses: z.array(DisposalWitnessSchema),
    note: z.string().nullable(),
    lines: z.array(QuarantineLineSchema),
  })
  .meta({ id: 'Disposal' });
export type Disposal = z.output<typeof DisposalSchema>;

export const DisposalListResponseSchema = z
  .object({
    disposals: z.array(DisposalSummarySchema),
    total: z.number().int(),
    totals: z
      .object({ quantity: z.number().int(), value })
      .meta({ description: 'Every disposal the filter finds, not only this page.' }),
  })
  .meta({ id: 'DisposalList' });
export type DisposalListResponse = z.output<typeof DisposalListResponseSchema>;
