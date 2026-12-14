import { CompleteSaleRequestSchema, IdParamsSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { counterProduct, counterSettings } from './counter.service.js';
import { completeSale, getSale, type SaleActor } from './sales.service.js';

export const completeSaleSchemas = { body: CompleteSaleRequestSchema };
export const getSaleSchemas = { params: IdParamsSchema };
export const counterProductSchemas = { params: IdParamsSchema };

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

    async counterSettings(req: Request, res: Response): Promise<void> {
      res.json(await counterSettings(db, branchOf(req), signedIn(req).user.id));
    },

    async counterProduct(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, counterProductSchemas);
      res.json(await counterProduct(db, branchOf(req), params.id));
    },
  };
}
