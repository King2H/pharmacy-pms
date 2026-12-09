import { ProductImportRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { checkProductImport, importProducts } from './productImport.service.js';

export const productImportSchemas = { body: ProductImportRequestSchema };

export function productImportController(db: Queryable) {
  return {
    async check(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, productImportSchemas);
      res.json(await checkProductImport(db, body));
    },

    async import(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, productImportSchemas);
      res.status(201).json(await importProducts(db, auditActor(req), body));
    },
  };
}
