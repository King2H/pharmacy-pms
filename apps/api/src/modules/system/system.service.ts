import { DEFAULT_TIME_ZONE, type ClockResponse } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { clockReading } from './system.policy.js';
import { readDatabaseClock } from './system.repository.js';

/** Use case: read the pharmacy's clock. The time zone becomes the branch's once branches exist (#17). */
export async function getClock(db: Queryable): Promise<ClockResponse> {
  return clockReading(await readDatabaseClock(db), DEFAULT_TIME_ZONE);
}
