import {
  CancelPurchaseOrderRequestSchema,
  CreatePurchaseOrderRequestSchema,
  IdParamsSchema,
  PurchaseOrderQuerySchema,
  UpdatePurchaseOrderRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  reorderSuggestions,
  sendPurchaseOrder,
  updatePurchaseOrder,
} from './purchaseOrders.service.js';

export const listPurchaseOrdersSchemas = { query: PurchaseOrderQuerySchema };
export const purchaseOrderSchemas = { params: IdParamsSchema };
export const createPurchaseOrderSchemas = { body: CreatePurchaseOrderRequestSchema };
export const updatePurchaseOrderSchemas = { params: IdParamsSchema, body: UpdatePurchaseOrderRequestSchema };
export const cancelPurchaseOrderSchemas = { params: IdParamsSchema, body: CancelPurchaseOrderRequestSchema };

export function purchaseOrdersController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPurchaseOrdersSchemas);
      res.json(await listPurchaseOrders(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, purchaseOrderSchemas);
      res.json(await getPurchaseOrder(db, branchOf(req), params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPurchaseOrderSchemas);
      res.status(201).json(await createPurchaseOrder(db, auditActor(req), branchOf(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updatePurchaseOrderSchemas);
      res.json(await updatePurchaseOrder(db, auditActor(req), branchOf(req), params.id, body));
    },

    async send(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, purchaseOrderSchemas);
      res.json(await sendPurchaseOrder(db, auditActor(req), branchOf(req), params.id));
    },

    async cancel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, cancelPurchaseOrderSchemas);
      res.json(await cancelPurchaseOrder(db, auditActor(req), branchOf(req), params.id, body));
    },

    async close(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, purchaseOrderSchemas);
      res.json(await closePurchaseOrder(db, auditActor(req), branchOf(req), params.id));
    },

    async suggestions(req: Request, res: Response): Promise<void> {
      res.json(await reorderSuggestions(db, branchOf(req)));
    },
  };
}
