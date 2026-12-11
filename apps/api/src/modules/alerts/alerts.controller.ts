import { AlertQuerySchema, IdParamsSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { acknowledgeAlert, listAlerts } from './alerts.service.js';

export const listAlertsSchemas = { query: AlertQuerySchema };
export const acknowledgeAlertSchemas = { params: IdParamsSchema };

export function alertsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listAlertsSchemas);
      res.json(await listAlerts(db, signedIn(req).branch.id, query));
    },

    async acknowledge(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, acknowledgeAlertSchemas);
      const session = signedIn(req);
      res.json(
        await acknowledgeAlert(db, { ...auditActor(req), userId: session.user.id }, session.branch.id, params.id),
      );
    },
  };
}
