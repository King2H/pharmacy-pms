import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { findBranchLocations } from './organization.repository.js';
import { getSetupStatus } from './organization.service.js';

export function organizationController(db: Queryable) {
  return {
    async setupStatus(_req: Request, res: Response): Promise<void> {
      res.json(await getSetupStatus(db));
    },

    async locations(req: Request, res: Response): Promise<void> {
      res.json(await findBranchLocations(db, signedIn(req).branch.id));
    },
  };
}
