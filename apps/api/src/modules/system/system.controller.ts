import { CspReportRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { valid } from '../../middleware/validate.js';
import { cspViolations } from './system.policy.js';
import { getClock, getSystemStatus } from './system.service.js';

export const cspReportSchemas = { body: CspReportRequestSchema };

/** Request → service → response. No business rules and no SQL here. */
export function systemController(db: Queryable, log: Logger, reports: AttemptLimiter) {
  return {
    async clock(_req: Request, res: Response): Promise<void> {
      res.json(await getClock(db));
    },

    async status(_req: Request, res: Response): Promise<void> {
      res.json(await getSystemStatus(db));
    },

    /**
     * Logged, never stored (#181). Past the limit a computer's reports are dropped unread, so a page stuck in a
     * loop of violations cannot fill the log; the browser gets the same answer either way.
     */
    cspReport(req: Request, res: Response): void {
      const computer = req.ip ?? 'unknown';
      if (reports.retryAfterSeconds(computer) === 0) {
        reports.recordFailure(computer);
        for (const violation of cspViolations(valid(req, cspReportSchemas).body)) {
          log.warn({ csp: violation }, 'Content Security Policy violation');
        }
      }
      res.status(204).end();
    },
  };
}
