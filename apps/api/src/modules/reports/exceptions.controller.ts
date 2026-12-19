import { ExceptionDocumentsQuerySchema, ExceptionsReportQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getExceptionDocuments, getExceptionsReport } from './exceptions.service.js';

export const exceptionsSchemas = { query: ExceptionsReportQuerySchema };
export const exceptionDocumentsSchemas = { query: ExceptionDocumentsQuerySchema };

export function exceptionsController(db: Queryable) {
  return {
    async report(req: Request, res: Response): Promise<void> {
      const { branch } = signedIn(req);
      res.json(await getExceptionsReport(db, { branch }, valid(req, exceptionsSchemas).query));
    },

    async documents(req: Request, res: Response): Promise<void> {
      const { branch } = signedIn(req);
      res.json(await getExceptionDocuments(db, { branch }, valid(req, exceptionDocumentsSchemas).query));
    },
  };
}
