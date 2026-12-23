import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { getClock, getSystemStatus } from './system.service.js';

/** Request → service → response. No business rules and no SQL here. */
export function systemController(db: Queryable) {
  return {
    async clock(_req: Request, res: Response): Promise<void> {
      res.json(await getClock(db));
    },

    async status(_req: Request, res: Response): Promise<void> {
      res.json(await getSystemStatus(db));
    },
  };
}
