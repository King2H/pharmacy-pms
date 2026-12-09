import { useContext } from 'react';
import { SignedInContext } from '../features/auth/index.js';
import type { CalendarPreference } from '../lib/dates.js';

/** The signed-in user's calendar; Ethiopian before sign-in. */
export function useCalendar(): CalendarPreference {
  return useContext(SignedInContext)?.user.calendar ?? 'ethiopian';
}
