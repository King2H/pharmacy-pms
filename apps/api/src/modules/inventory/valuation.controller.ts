import { StockValuationQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { stockValuation } from './valuation.service.js';

export const stockValuationSchemas = { query: StockValuationQuerySchema };

export function valuationController(db: Queryable) {
  return {
    async valuation(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, stockValuationSchemas);
      res.json(await stockValuation(db, { branchId: signedIn(req).branch.id, query }));
    },
  };
}
