import { ProfitabilityDocumentsQuerySchema, ProfitabilityQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getProfitability, getProfitabilityDocuments } from './profitability.service.js';

export const profitabilitySchemas = { query: ProfitabilityQuerySchema };
export const profitDocumentsSchemas = { query: ProfitabilityDocumentsQuerySchema };

export function profitabilityController(db: Queryable) {
  return {
    async report(req: Request, res: Response): Promise<void> {
      const { branch } = signedIn(req);
      res.json(await getProfitability(db, { branch }, valid(req, profitabilitySchemas).query));
    },

    async documents(req: Request, res: Response): Promise<void> {
      const { branch } = signedIn(req);
      res.json(await getProfitabilityDocuments(db, { branch }, valid(req, profitDocumentsSchemas).query));
    },
  };
}
