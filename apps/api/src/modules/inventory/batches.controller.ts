import {
  BatchQuerySchema,
  BatchStatusChangeRequestSchema,
  CreateRecallRequestSchema,
  IdParamsSchema,
  RecallQuerySchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { changeBatchStatus, createRecall, getBatch, getRecall, listBatches, listRecalls } from './batches.service.js';
import type { DocumentRefLookups } from './documentRefs.js';

export const listBatchesSchemas = { query: BatchQuerySchema };
export const batchSchemas = { params: IdParamsSchema };
export const changeBatchStatusSchemas = { params: IdParamsSchema, body: BatchStatusChangeRequestSchema };
export const listRecallsSchemas = { query: RecallQuerySchema };
export const recallSchemas = { params: IdParamsSchema };
export const createRecallSchemas = { body: CreateRecallRequestSchema };

export function batchesController(db: Queryable, lookups: DocumentRefLookups) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const change = (action: 'block' | 'unblock') => async (req: Request, res: Response) => {
    const { params, body } = valid(req, changeBatchStatusSchemas);
    res.json(await changeBatchStatus(db, lookups, auditActor(req), branchOf(req), params.id, action, body));
  };
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listBatchesSchemas);
      res.json(await listBatches(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, batchSchemas);
      res.json(await getBatch(db, lookups, branchOf(req), params.id));
    },

    block: change('block'),
    unblock: change('unblock'),

    async listRecalls(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listRecallsSchemas);
      res.json(await listRecalls(db, query));
    },

    async getRecall(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, recallSchemas);
      res.json(await getRecall(db, params.id));
    },

    async createRecall(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createRecallSchemas);
      res.status(201).json(await createRecall(db, auditActor(req), branchOf(req), body));
    },
  };
}
