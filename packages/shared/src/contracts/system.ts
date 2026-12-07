import { z } from 'zod';

export const HealthResponseSchema = z.object({ status: z.literal('ok') }).meta({ id: 'HealthResponse' });

export const EthiopianDateSchema = z.object({
  year: z.int(),
  month: z.int().min(1).max(13),
  day: z.int().min(1).max(30),
});

/**
 * `GET /api/v1/system/clock`: the server's clock, the one every counter shares. Business dates, expiry
 * checks and document dates come from it, never from the counter PC's own clock.
 */
export const ClockResponseSchema = z
  .object({
    serverTime: z.iso.datetime().meta({ description: 'Now, from the database server, in UTC.' }),
    timeZone: z.string().meta({ description: 'The time zone business dates are counted in.' }),
    businessDate: z.iso.date().meta({ description: 'Today in that time zone (Gregorian).' }),
    ethiopianDate: EthiopianDateSchema.meta({ description: 'The same day in the Ethiopian calendar.' }),
  })
  .meta({ id: 'ClockResponse' });

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type ClockResponse = z.infer<typeof ClockResponseSchema>;
