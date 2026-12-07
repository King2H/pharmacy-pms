import { businessDate, toEthiopian, type ClockResponse } from '@pms/shared';

/** Pure: what a moment means for the pharmacy's day, in the branch's time zone. */
export function clockReading(now: Date, timeZone: string): ClockResponse {
  const today = businessDate(now, timeZone);
  return { serverTime: now.toISOString(), timeZone, businessDate: today, ethiopianDate: toEthiopian(today) };
}
