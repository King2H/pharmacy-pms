import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { BatchSummarySchema } from './batches.js';
import { BATCH_STATUSES, LocationSummarySchema } from './stock.js';

/**
 * Near-expiry lists and the expiry calendar (#67, FR-BAT-4, FR-RPT-3, Phase 1 §5.4). Lots are grouped by the
 * thresholds of `expiry.near_expiry_days` (longest first), with what they are worth at cost and what to do about
 * them while there is time. Expired stock is listed apart: the daily expiry run moves it to Quarantine, where it
 * waits for a return to the supplier or a disposal.
 */

/** What can still be done with stock before it expires, nearest first. */
export const EXPIRY_ACTIONS = ['return', 'transfer', 'promote'] as const;
export type ExpiryAction = (typeof EXPIRY_ACTIONS)[number];

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_CALENDAR_MONTHS = 24;

/**
 * `GET /expiry`: the near-expiry list, or the stock expiring in one month of the calendar, or in a period chosen in
 * either calendar (#140).
 */
export const ExpiryReportQuerySchema = z
  .object({
    month: z
      .string()
      .regex(MONTH, 'A month as YYYY-MM')
      .optional()
      .meta({ description: 'Only stock expiring in this month (YYYY-MM), whatever the thresholds.' }),
    from: z.iso.date().optional().meta({ description: 'With `to`: only stock expiring from this day.' }),
    to: z.iso.date().optional().meta({ description: 'With `from`: only stock expiring up to this day.' }),
  })
  .superRefine((query, context) => {
    if ((query.from === undefined) !== (query.to === undefined)) {
      context.addIssue({ code: 'custom', path: [query.from ? 'to' : 'from'], message: 'Give the first and last day' });
    } else if (query.from && query.to && query.from > query.to) {
      context.addIssue({ code: 'custom', path: ['to'], message: 'The period ends before it starts' });
    }
    if (query.month && query.from) {
      context.addIssue({ code: 'custom', path: ['month'], message: 'A month or a period, not both' });
    }
  });
export type ExpiryReportQuery = z.output<typeof ExpiryReportQuerySchema>;

const quantity = z.number().int().meta({ description: 'Base units.' });
const value = z.string().nullable().meta({ description: 'Worth at the lots’ cost; null without costs.view.' });

export const ExpiryLineSchema = z
  .object({
    batchId: z.uuid(),
    product: BatchSummarySchema.shape.product,
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    batchStatus: z.enum(BATCH_STATUSES),
    location: LocationSummarySchema,
    quantity,
    value,
    daysLeft: z.number().int().meta({ description: 'Days until the expiry date; below zero once expired.' }),
    threshold: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'The shortest near-expiry threshold the lot is within; null: none, or expired.' }),
    actions: z.array(z.enum(EXPIRY_ACTIONS)),
  })
  .meta({ id: 'ExpiryLine' });
export type ExpiryLine = z.output<typeof ExpiryLineSchema>;

const TotalSchema = z.object({ lots: z.number().int(), quantity, value });
export type ExpiryTotal = z.output<typeof TotalSchema>;

export const ExpiryReportResponseSchema = z
  .object({
    today: z.iso.date(),
    month: z.string().nullable(),
    period: z
      .object({ from: z.iso.date(), to: z.iso.date() })
      .nullable()
      .meta({ description: 'The period asked for; expired stock is then not listed.' }),
    thresholds: z.array(z.number().int()),
    near: z.array(ExpiryLineSchema).meta({ description: 'Expiring soon, outside Quarantine, nearest first.' }),
    expired: z.array(ExpiryLineSchema).meta({ description: 'Expired stock still held, wherever it is.' }),
    totals: z.object({
      thresholds: z.array(TotalSchema.extend({ days: z.number().int() })),
      expired: TotalSchema,
    }),
  })
  .meta({ id: 'ExpiryReportResponse' });
export type ExpiryReportResponse = z.output<typeof ExpiryReportResponseSchema>;

/** `GET /expiry/calendar`: stock outside Quarantine by the month it expires, from this month on. */
export const ExpiryCalendarQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(MAX_CALENDAR_MONTHS).default(12),
});
export type ExpiryCalendarQuery = z.output<typeof ExpiryCalendarQuerySchema>;

export const ExpiryCalendarResponseSchema = z
  .object({
    today: z.iso.date(),
    months: z.array(TotalSchema.extend({ month: z.string().regex(MONTH) })),
    later: TotalSchema.meta({ description: 'Expiring after the last month listed.' }),
  })
  .meta({ id: 'ExpiryCalendarResponse' });
export type ExpiryCalendarResponse = z.output<typeof ExpiryCalendarResponseSchema>;
