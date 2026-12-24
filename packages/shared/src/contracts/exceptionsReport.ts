import { z } from 'zod';
import { PNL_SCOPES, reportPeriod, withinReportPeriod } from './profitAndLoss.js';

/**
 * The exceptions report (#138, FR-RPT-8): what a manager reviews by user, read from the documents and the audit log
 * of a period; nothing is stored.
 */

/**
 * One kind of exception:
 * - shortage, overage: shifts of the user closed with cash short or over;
 * - void: sales the user voided; return: returns the user took, with what they refunded;
 * - discount: the user's sales with a discount; discountAboveLimit: those that needed an approval;
 * - fefoOverride: stock the user took from another lot than FEFO picks (audit log);
 * - referenceOverride: payment references the user took again with an approval;
 * - adjustmentAboveLimit: the user's stock adjustments above their role's limit, with an approval;
 * - allergyOverride: sales and dispensing orders the user verified past an allergy warning (#160), with the reason;
 * - lateEntry: paper sales the user entered afterwards (#164), at their totals, with the slip number.
 * - batchCorrection: lots whose batch number or expiry the user corrected (#167), at the value moved, with the reason.
 */
export const EXCEPTION_KINDS = [
  'shortage',
  'overage',
  'void',
  'return',
  'discount',
  'discountAboveLimit',
  'fefoOverride',
  'referenceOverride',
  'adjustmentAboveLimit',
  'allergyOverride',
  'lateEntry',
  'batchCorrection',
] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

/** What a user is flagged for: voids or discounts above the set share of their sales. */
export const EXCEPTION_FLAGS = ['voids', 'discounts'] as const;
export type ExceptionFlag = (typeof EXCEPTION_FLAGS)[number];

const amount = z.string().meta({ description: 'Birr, two decimals.' });
const NamedRefSchema = z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() });
const UserRefSchema = z.object({ id: z.uuid(), username: z.string(), fullName: z.string() });

export const ExceptionFigureSchema = z.object({
  count: z.number().int(),
  amount: amount
    .nullable()
    .meta({ description: 'Null where there is no amount (a FEFO or reference override): the count says it all.' }),
});
export type ExceptionFigure = z.infer<typeof ExceptionFigureSchema>;

const figures = z.object(
  Object.fromEntries(EXCEPTION_KINDS.map((kind) => [kind, ExceptionFigureSchema])) as Record<
    ExceptionKind,
    typeof ExceptionFigureSchema
  >,
);

/** `GET /reports/exceptions`. */
export const ExceptionsReportQuerySchema = withinReportPeriod(z.object(reportPeriod)).meta({
  id: 'ExceptionsReportQuery',
});
export type ExceptionsReportQuery = z.infer<typeof ExceptionsReportQuerySchema>;

export const ExceptionsUserSchema = z.object({
  user: UserRefSchema,
  sales: amount.meta({ description: 'What the user rang up in the period, voided sales included.' }),
  saleCount: z.number().int(),
  figures,
  voidShare: z
    .string()
    .nullable()
    .meta({ description: 'Voids against sales, in percent to one decimal; null with no sales.' }),
  discountShare: z
    .string()
    .nullable()
    .meta({ description: 'Discounts against sales, in percent to one decimal; null with no sales.' }),
  flags: z.array(z.enum(EXCEPTION_FLAGS)),
});
export type ExceptionsUser = z.infer<typeof ExceptionsUserSchema>;

export const ExceptionsReportSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    scope: z.enum(PNL_SCOPES),
    branch: NamedRefSchema.nullable(),
    voidShareLimit: z.number().nullable().meta({ description: 'The setting reports.void_share_flag_percent.' }),
    discountShareLimit: z.number().nullable().meta({ description: 'The setting reports.discount_share_flag_percent.' }),
    users: z.array(ExceptionsUserSchema).meta({ description: 'Users with an exception; flagged first, then by name.' }),
    totals: figures,
  })
  .meta({ id: 'ExceptionsReport' });
export type ExceptionsReport = z.infer<typeof ExceptionsReportSchema>;

/** `GET /reports/exceptions/documents`: the documents behind one figure of one user. */
export const ExceptionDocumentsQuerySchema = withinReportPeriod(
  z.object({
    ...reportPeriod,
    userId: z.uuid(),
    kind: z.enum(EXCEPTION_KINDS),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
).meta({ id: 'ExceptionDocumentsQuery' });
export type ExceptionDocumentsQuery = z.infer<typeof ExceptionDocumentsQuerySchema>;

export const ExceptionDocumentSchema = z.object({
  type: z.string().meta({
    description:
      'shift, sale, sale_void, sale_return, stock_adjustment, dispensing_order, batch_correction, or the document a ' +
      'reference is on.',
  }),
  id: z.uuid().meta({ description: 'The document; for a void, the sale it voided.' }),
  number: z.string().nullable(),
  businessDate: z.iso.date(),
  branchCode: z.string(),
  amount: amount.nullable(),
  note: z.string().nullable().meta({
    description:
      "The reason, variance note or the reference taken again; for an allergy override, the reason's code (never the note).",
  }),
  approvedBy: z.string().nullable().meta({ description: 'Who approved it, where it needed an approval.' }),
});
export type ExceptionDocument = z.infer<typeof ExceptionDocumentSchema>;

export const ExceptionDocumentsSchema = z
  .object({ documents: z.array(ExceptionDocumentSchema), total: z.number().int() })
  .meta({ id: 'ExceptionDocuments' });
export type ExceptionDocuments = z.infer<typeof ExceptionDocumentsSchema>;
