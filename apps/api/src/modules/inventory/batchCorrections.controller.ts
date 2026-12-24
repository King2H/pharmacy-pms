import { BatchCorrectionParamsSchema, CreateBatchCorrectionRequestSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { correctBatch, getBatchCorrection } from './batchCorrections.service.js';

export const batchCorrectionSchemas = { params: BatchCorrectionParamsSchema };
export const createBatchCorrectionSchemas = { body: CreateBatchCorrectionRequestSchema };

export function batchCorrectionsController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  return {
    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, batchCorrectionSchemas);
      res.json(await getBatchCorrection(db, branchOf(req), params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createBatchCorrectionSchemas);
      res.status(201).json(await correctBatch(db, auditActor(req), branchOf(req), body));
    },
  };
}
