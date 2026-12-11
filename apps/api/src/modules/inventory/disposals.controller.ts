import { CreateDisposalRequestSchema, DisposalQuerySchema, IdParamsSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import type { DocumentRefLookups } from './documentRefs.js';
import { createDisposal, getDisposal, listDisposals, type DisposalActor } from './disposals.service.js';
import { quarantineStock } from './quarantine.service.js';

export const listDisposalsSchemas = { query: DisposalQuerySchema };
export const disposalSchemas = { params: IdParamsSchema };
export const createDisposalSchemas = { body: CreateDisposalRequestSchema };

export function disposalsController(db: Queryable, lookups: DocumentRefLookups) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const canSeeCosts = (req: Request) => signedIn(req).permissions.includes('costs.view');
  const actorOf = (req: Request): DisposalActor => ({
    ...auditActor(req),
    userId: signedIn(req).user.id,
    canSeeCosts: canSeeCosts(req),
  });
  return {
    async quarantine(req: Request, res: Response): Promise<void> {
      res.json({ lots: await quarantineStock(db, lookups, branchOf(req), { withCost: canSeeCosts(req) }) });
    },

    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listDisposalsSchemas);
      res.json(await listDisposals(db, branchOf(req), query, canSeeCosts(req)));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, disposalSchemas);
      res.json(await getDisposal(db, branchOf(req), params.id, canSeeCosts(req)));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createDisposalSchemas);
      res.status(201).json(await createDisposal(db, actorOf(req), branchOf(req), body));
    },
  };
}
