import { businessDate, IdParamsSchema, OpeningStockRequestSchema, SetStockLevelRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { findBranch } from '../organization/index.js';
import { stockOnHand } from './ledger.service.js';
import { checkOpeningStock, listOpeningStocks, postOpeningStock } from './openingStock.service.js';
import { getStockLevel, setStockLevel } from './stockLevels.service.js';

export const getStockLevelSchemas = { params: IdParamsSchema };
export const setStockLevelSchemas = { params: IdParamsSchema, body: SetStockLevelRequestSchema };
export const stockOnHandSchemas = { params: IdParamsSchema };
export const openingStockSchemas = { body: OpeningStockRequestSchema };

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

    async stockOnHand(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockOnHandSchemas);
      const session = signedIn(req);
      const branch = await findBranch(db, session.branch.id);
      res.json(
        await stockOnHand(db, {
          branchId: session.branch.id,
          productId: params.id,
          withCost: session.permissions.includes('costs.view'),
          today: businessDate(new Date(), branch?.timeZone),
        }),
      );
    },

    async listOpeningStock(req: Request, res: Response): Promise<void> {
      res.json(await listOpeningStocks(db, signedIn(req).branch.id));
    },

    async checkOpeningStock(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, openingStockSchemas);
      res.json(await checkOpeningStock(db, signedIn(req).branch.id, body));
    },

    async postOpeningStock(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, openingStockSchemas);
      res.status(201).json(await postOpeningStock(db, auditActor(req), signedIn(req).branch.id, body));
    },
  };
}
