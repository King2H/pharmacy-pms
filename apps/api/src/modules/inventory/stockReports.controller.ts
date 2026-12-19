import { SlowStockQuerySchema, StockMovementsQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import type { DocumentRefLookups } from './documentRefs.js';
import { getSlowStock, getStockMovements, type StockReader } from './stockReports.service.js';

export const stockMovementsSchemas = { query: StockMovementsQuerySchema };
export const slowStockSchemas = { query: SlowStockQuerySchema };

export function stockReportsController(db: Queryable, lookups: DocumentRefLookups) {
  const reader = (req: Request): StockReader => {
    const session = signedIn(req);
    return { branch: session.branch, withCost: session.permissions.includes('costs.view') };
  };
  return {
    async movements(req: Request, res: Response): Promise<void> {
      res.json(await getStockMovements(db, lookups, reader(req), valid(req, stockMovementsSchemas).query));
    },

    async slowStock(req: Request, res: Response): Promise<void> {
      res.json(await getSlowStock(db, reader(req), valid(req, slowStockSchemas).query));
    },
  };
}
