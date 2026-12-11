import {
  CreateSupplierReturnRequestSchema,
  IdParamsSchema,
  SupplierReturnableQuerySchema,
  SupplierReturnQuerySchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  createSupplierReturn,
  getSupplierReturn,
  listSupplierReturns,
  returnableStock,
  type SupplierReturnActor,
} from './supplierReturns.service.js';

export const returnableStockSchemas = { query: SupplierReturnableQuerySchema };
export const listSupplierReturnsSchemas = { query: SupplierReturnQuerySchema };
export const supplierReturnSchemas = { params: IdParamsSchema };
export const createSupplierReturnSchemas = { body: CreateSupplierReturnRequestSchema };

export function supplierReturnsController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const canSeeCosts = (req: Request) => signedIn(req).permissions.includes('costs.view');
  const actorOf = (req: Request): SupplierReturnActor => ({
    ...auditActor(req),
    userId: signedIn(req).user.id,
    canSeeCosts: canSeeCosts(req),
  });
  return {
    async returnable(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, returnableStockSchemas);
      res.json({ lots: await returnableStock(db, branchOf(req), query.supplierId, canSeeCosts(req)) });
    },

    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listSupplierReturnsSchemas);
      res.json(await listSupplierReturns(db, branchOf(req), query, canSeeCosts(req)));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, supplierReturnSchemas);
      res.json(await getSupplierReturn(db, branchOf(req), params.id, canSeeCosts(req)));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createSupplierReturnSchemas);
      res.status(201).json(await createSupplierReturn(db, actorOf(req), branchOf(req), body));
    },
  };
}
