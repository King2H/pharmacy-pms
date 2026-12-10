import { CreateStockAdjustmentRequestSchema, IdParamsSchema, StockAdjustmentQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  createStockAdjustment,
  getStockAdjustment,
  listStockAdjustments,
  type AdjustmentActor,
} from './adjustments.service.js';

export const listStockAdjustmentsSchemas = { query: StockAdjustmentQuerySchema };
export const stockAdjustmentSchemas = { params: IdParamsSchema };
export const createStockAdjustmentSchemas = { body: CreateStockAdjustmentRequestSchema };

export function stockAdjustmentsController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const canSeeCosts = (req: Request) => signedIn(req).permissions.includes('costs.view');
  const actorOf = (req: Request): AdjustmentActor => ({
    ...auditActor(req),
    userId: signedIn(req).user.id,
    canSeeCosts: canSeeCosts(req),
  });
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listStockAdjustmentsSchemas);
      res.json(await listStockAdjustments(db, branchOf(req), query, canSeeCosts(req)));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockAdjustmentSchemas);
      res.json(await getStockAdjustment(db, branchOf(req), params.id, canSeeCosts(req)));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createStockAdjustmentSchemas);
      const client = { ip: req.ip, userAgent: req.get('user-agent') };
      res.status(201).json(await createStockAdjustment(db, { limiter, client }, actorOf(req), branchOf(req), body));
    },
  };
}
