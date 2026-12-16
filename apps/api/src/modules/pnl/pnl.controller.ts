import { ProfitAndLossDocumentsQuerySchema, ProfitAndLossQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getProfitAndLoss, getProfitAndLossDocuments, type PnlReader } from './pnl.service.js';

export const reportSchemas = { query: ProfitAndLossQuerySchema };
export const documentsSchemas = { query: ProfitAndLossDocumentsQuerySchema };

export function pnlController(db: Queryable) {
  const readerOf = (req: Request): PnlReader => {
    const { branch, permissions } = signedIn(req);
    return { branch, permissions };
  };
  return {
    async report(req: Request, res: Response): Promise<void> {
      res.json(await getProfitAndLoss(db, readerOf(req), valid(req, reportSchemas).query));
    },

    async documents(req: Request, res: Response): Promise<void> {
      res.json(await getProfitAndLossDocuments(db, readerOf(req), valid(req, documentsSchemas).query));
    },
  };
}
