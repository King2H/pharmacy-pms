import { z } from 'zod';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';

/**
 * Business day close (#94, FR-FIN-2, Phase 1 §5.6 and §8.5). A manager (day.close) closes a branch's business day
 * once its shifts, and those of the days before, are closed. The day is then locked: nothing more is dated on or
 * before it, and what comes later goes to the next day. The day report is read from the day's documents (ADR-0016),
 * whether the day is open or closed.
 */

export const DayReportQuerySchema = z.object({
  date: z.iso.date().optional().meta({ description: 'The business date; today at the branch by default.' }),
});

export const CloseDayRequestSchema = z.object({
  businessDate: z.iso.date().meta({ description: 'The day to close: today or an earlier day not yet closed.' }),
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((note) => (note ? note : null)),
});

const MethodSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAm: z.string().nullable(),
  kind: z.enum(PAYMENT_METHOD_KINDS),
});

const CountedSchema = z.object({
  count: z.int().nonnegative(),
  total: z.string(),
});

export const DAY_STATUSES = ['open', 'closed'] as const;
export const DAY_REFERENCE_KINDS = ['sale', 'void', 'return', 'payment', 'payment_void'] as const;

export const DayReportSchema = z
  .object({
    businessDate: z.iso.date(),
    status: z.enum(DAY_STATUSES),
    closedThrough: z.iso
      .date()
      .nullable()
      .meta({ description: "The branch's latest closed day: it and every day before it are locked." }),
    close: z
      .object({
        closedAt: z.iso.datetime({ offset: true }),
        closedBy: z.object({ id: z.uuid(), name: z.string() }),
        note: z.string().nullable(),
      })
      .nullable(),
    sales: CountedSchema.meta({ description: 'Sales of the day, voided ones included, at their totals.' }),
    voids: CountedSchema.meta({ description: 'Voids made that day, at the totals of the sales they reverse.' }),
    returns: CountedSchema.meta({ description: 'Returns made that day, at what was refunded.' }),
    lateEntries: CountedSchema.meta({
      description: "The day's sales entered afterwards from paper slips (#164), already counted in `sales`.",
    }),
    methods: z
      .array(
        z.object({
          method: MethodSchema,
          taken: z.string().meta({ description: "Taken by this method in the day's sales." }),
          refunded: z.string().meta({ description: "Given back by this method by the day's voids and returns." }),
          received: z.string().meta({
            description: 'Customer payments taken by this method that day, less payments voided that day (#128).',
          }),
          net: z.string().meta({ description: 'Taken − refunded + received.' }),
        }),
      )
      .meta({ description: 'By payment method, in its order at the counter.' }),
    references: z
      .array(
        z.object({
          method: MethodSchema,
          kind: z.enum(DAY_REFERENCE_KINDS),
          number: z
            .string()
            .meta({ description: 'The sale, void, return or customer payment the reference was given with.' }),
          reference: z.string(),
          payer: z
            .string()
            .nullable()
            .meta({ description: 'Who paid, a name or a phone number, where one was given.' }),
          amount: z.string().meta({ description: 'Negative for a refund or a voided payment.' }),
          createdAt: z.iso.datetime({ offset: true }),
        }),
      )
      .meta({ description: 'Every mobile money, bank and card reference of the day, to match against statements.' }),
    customerPayments: z
      .object({
        received: CountedSchema.meta({ description: 'Payments dated that day, voided ones included.' }),
        voided: CountedSchema.meta({ description: 'Payments voided that day.' }),
        payments: z.array(
          z.object({
            id: z.uuid(),
            number: z.string(),
            customer: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
            method: MethodSchema,
            reference: z.string().nullable(),
            payer: z.string().nullable(),
            amount: z.string(),
            status: z.enum(['posted', 'voided']),
          }),
        ),
      })
      .meta({ description: 'Money credit customers paid back that day (#128), with the references.' }),
    shifts: z.array(
      z.object({
        id: z.uuid(),
        number: z.string(),
        cashier: z.object({ id: z.uuid(), name: z.string() }),
        drawer: z.string(),
        status: z.enum(['open', 'closed']),
        openingFloat: z.string(),
        expectedCash: z.string().nullable(),
        countedCash: z.string().nullable(),
        variance: z.string().nullable(),
      }),
    ),
    cash: z
      .object({ expected: z.string(), counted: z.string(), variance: z.string() })
      .meta({ description: 'The closed shifts of the day together.' }),
  })
  .meta({ id: 'DayReport' });

export type DayReportQuery = z.output<typeof DayReportQuerySchema>;
export type CloseDayRequest = z.output<typeof CloseDayRequestSchema>;
export type DayReport = z.output<typeof DayReportSchema>;
