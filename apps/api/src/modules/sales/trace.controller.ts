import { IdParamsSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { batchSales, saleTrace } from './trace.service.js';

export const batchSalesSchemas = { params: IdParamsSchema };
export const saleTraceSchemas = { params: IdParamsSchema };

export function traceController(db: Queryable) {
  return {
    async batchSales(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, batchSalesSchemas);
      const session = signedIn(req);
      const seesPatients =
        session.permissions.includes('patients.view') || session.permissions.includes('patients.manage');
      res.json(await batchSales(db, { branchId: session.branch.id, seesPatients, actor: auditActor(req) }, params.id));
    },

    async saleTrace(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, saleTraceSchemas);
      res.json(await saleTrace(db, signedIn(req).branch.id, params.id));
    },
  };
}
