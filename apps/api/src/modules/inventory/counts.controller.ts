import {
  ControlledSignOffRequestSchema,
  CreateStockCountRequestSchema,
  IdParamsSchema,
  RecordStockCountRequestSchema,
  StockCountLineQuerySchema,
  StockCountQuerySchema,
  StockCountReasonRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  cancelStockCount,
  createStockCount,
  getStockCount,
  listStockCountLines,
  listStockCounts,
  postStockCount,
  recordStockCount,
  reopenStockCount,
  signOffControlledCount,
  submitStockCount,
  type CountActor,
} from './counts.service.js';

export const listStockCountsSchemas = { query: StockCountQuerySchema };
export const stockCountSchemas = { params: IdParamsSchema };
export const stockCountLinesSchemas = { params: IdParamsSchema, query: StockCountLineQuerySchema };
export const createStockCountSchemas = { body: CreateStockCountRequestSchema };
export const recordStockCountSchemas = { params: IdParamsSchema, body: RecordStockCountRequestSchema };
export const stockCountReasonSchemas = { params: IdParamsSchema, body: StockCountReasonRequestSchema };
export const controlledSignOffSchemas = { params: IdParamsSchema, body: ControlledSignOffRequestSchema };

export function stockCountsController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const permissionsOf = (req: Request) => signedIn(req).permissions;
  const actorOf = (req: Request): CountActor => ({
    ...auditActor(req),
    userId: signedIn(req).user.id,
    permissions: permissionsOf(req),
  });
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listStockCountsSchemas);
      res.json(await listStockCounts(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockCountSchemas);
      res.json(await getStockCount(db, branchOf(req), params.id, permissionsOf(req)));
    },

    async lines(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, stockCountLinesSchemas);
      res.json(await listStockCountLines(db, branchOf(req), params.id, query, permissionsOf(req)));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createStockCountSchemas);
      res.status(201).json(await createStockCount(db, actorOf(req), branchOf(req), body));
    },

    async record(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, recordStockCountSchemas);
      res.json(await recordStockCount(db, actorOf(req), branchOf(req), params.id, body));
    },

    async submit(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockCountSchemas);
      res.json(await submitStockCount(db, actorOf(req), branchOf(req), params.id));
    },

    async reopen(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, stockCountReasonSchemas);
      res.json(await reopenStockCount(db, actorOf(req), branchOf(req), params.id, body.reason));
    },

    async signOff(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, controlledSignOffSchemas);
      res.json(await signOffControlledCount(db, actorOf(req), branchOf(req), params.id, body.note));
    },

    async post(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockCountSchemas);
      res.json(await postStockCount(db, actorOf(req), branchOf(req), params.id));
    },

    async cancel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, stockCountReasonSchemas);
      res.json(await cancelStockCount(db, actorOf(req), branchOf(req), params.id, body.reason));
    },
  };
}
