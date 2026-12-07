import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { getSetupStatus } from './organization.service.js';

export function organizationController(db: Queryable) {
  return {
    async setupStatus(_req: Request, res: Response): Promise<void> {
      res.json(await getSetupStatus(db));
    },
  };
}
