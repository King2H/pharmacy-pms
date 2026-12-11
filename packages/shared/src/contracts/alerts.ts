import { z } from 'zod';

/**
 * Alerts (#67, Phase 1 §7.3): what a branch should act on, raised by background jobs. An alert is never removed;
 * someone acknowledges it once they have seen to it. Expiry raises two kinds and the low-stock check one
 * (#83); backups and licences follow.
 */

export const ALERT_KINDS = ['expired_quarantined', 'near_expiry', 'low_stock'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const AlertDataSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('expired_quarantined'),
    quarantineId: z.uuid(),
    number: z.string(),
    lots: z.number().int(),
    quantity: z.number().int(),
  }),
  z.object({
    kind: z.literal('near_expiry'),
    days: z.number().int().meta({ description: 'The near-expiry threshold the lots came within.' }),
    lots: z.number().int(),
    quantity: z.number().int(),
  }),
  z.object({
    kind: z.literal('low_stock'),
    products: z.number().int().meta({ description: 'Products at or below their reorder level.' }),
    newlyLow: z.number().int().meta({ description: 'Of those, how many fell there since the last check.' }),
  }),
]);
export type AlertData = z.output<typeof AlertDataSchema>;

export const AlertSchema = z
  .object({
    id: z.uuid(),
    severity: z.enum(ALERT_SEVERITIES),
    businessDate: z.iso.date(),
    createdAt: z.iso.datetime({ offset: true }),
    data: AlertDataSchema,
    acknowledgedAt: z.iso.datetime({ offset: true }).nullable(),
    acknowledgedBy: z.string().nullable().meta({ description: 'Full name of who acknowledged it.' }),
  })
  .meta({ id: 'Alert' });
export type Alert = z.output<typeof AlertSchema>;

export const AlertQuerySchema = z.object({
  status: z.enum(['open', 'all']).default('open'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AlertQuery = z.output<typeof AlertQuerySchema>;

export const AlertListResponseSchema = z
  .object({ alerts: z.array(AlertSchema), open: z.number().int().meta({ description: 'Open alerts in all.' }) })
  .meta({ id: 'AlertListResponse' });
export type AlertListResponse = z.output<typeof AlertListResponseSchema>;
