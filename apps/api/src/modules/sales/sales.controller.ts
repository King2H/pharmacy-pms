import {
  CompleteSaleRequestSchema,
  HeldSaleQuerySchema,
  HoldSaleRequestSchema,
  IdParamsSchema,
  ReceiptPrintRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { counterProduct, counterSettings } from './counter.service.js';
import { discardHeldSale, holdSale, listHeldSales, recallHeldSale, removeStaleHeldSales } from './heldSales.service.js';
import { getReceipt, printReceipt } from './receipts.service.js';
import { completeSale, getSale, type SaleActor } from './sales.service.js';

export const completeSaleSchemas = { body: CompleteSaleRequestSchema };
export const getSaleSchemas = { params: IdParamsSchema };
export const counterProductSchemas = { params: IdParamsSchema };
export const getReceiptSchemas = { params: IdParamsSchema };
export const printReceiptSchemas = { params: IdParamsSchema, body: ReceiptPrintRequestSchema };
export const holdSaleSchemas = { body: HoldSaleRequestSchema };
export const listHeldSalesSchemas = { query: HeldSaleQuerySchema };
export const heldSaleSchemas = { params: IdParamsSchema };

export function salesController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const actorOf = (req: Request): SaleActor => {
    const { permissions, user } = signedIn(req);
    return { ...auditActor(req), userId: user.id, permissions };
  };
  return {
    async complete(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, completeSaleSchemas);
      const client = { ip: req.ip, userAgent: req.get('user-agent') };
      const { sale, replayed } = await completeSale(db, { limiter, client }, actorOf(req), branchOf(req), body);
      res.status(replayed ? 200 : 201).json(sale);
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getSaleSchemas);
      const withCost = signedIn(req).permissions.includes('costs.view');
      res.json(await getSale(db, branchOf(req), params.id, withCost));
    },

    async receipt(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getReceiptSchemas);
      res.json(await getReceipt(db, branchOf(req), params.id));
    },

    async printReceipt(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, printReceiptSchemas);
      res.status(201).json(await printReceipt(db, actorOf(req), branchOf(req), params.id, body));
    },

    async hold(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, holdSaleSchemas);
      res.status(201).json(await holdSale(db, signedIn(req).user.id, branchOf(req), body));
    },

    async listHeld(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listHeldSalesSchemas);
      res.json(await listHeldSales(db, branchOf(req), query));
    },

    async recall(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, heldSaleSchemas);
      res.json(await recallHeldSale(db, branchOf(req), params.id));
    },

    async discardHeld(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, heldSaleSchemas);
      await discardHeldSale(db, auditActor(req), branchOf(req), params.id);
      res.status(204).end();
    },

    async removeStaleHeld(req: Request, res: Response): Promise<void> {
      res.json(await removeStaleHeldSales(db, auditActor(req), branchOf(req)));
    },

    async counterSettings(req: Request, res: Response): Promise<void> {
      res.json(await counterSettings(db, branchOf(req), signedIn(req).user.id));
    },

    async counterProduct(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, counterProductSchemas);
      res.json(await counterProduct(db, branchOf(req), params.id));
    },
  };
}
