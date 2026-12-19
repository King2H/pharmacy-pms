import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { getDashboard } from './dashboard.service.js';

export function dashboardController(db: Queryable) {
  return {
    async dashboard(req: Request, res: Response): Promise<void> {
      const { user, branch, permissions } = signedIn(req);
      res.json(await getDashboard(db, { userId: user.id, ip: req.ip ?? null, branch, permissions }));
    },
  };
}
