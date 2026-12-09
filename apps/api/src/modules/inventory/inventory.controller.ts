import { IdParamsSchema, SetStockLevelRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getStockLevel, setStockLevel } from './stockLevels.service.js';

export const getStockLevelSchemas = { params: IdParamsSchema };
export const setStockLevelSchemas = { params: IdParamsSchema, body: SetStockLevelRequestSchema };

export function inventoryController(db: Queryable) {
  return {
    async getStockLevel(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getStockLevelSchemas);
      res.json(await getStockLevel(db, params.id, signedIn(req).branch.id));
    },

    async setStockLevel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, setStockLevelSchemas);
      res.json(await setStockLevel(db, auditActor(req), signedIn(req).branch.id, params.id, body));
    },
  };
}
