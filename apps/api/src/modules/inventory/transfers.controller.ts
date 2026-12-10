import {
  CancelStockTransferRequestSchema,
  IdParamsSchema,
  SaveStockTransferRequestSchema,
  StockTransferQuerySchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  cancelStockTransfer,
  createStockTransfer,
  getStockTransfer,
  listStockTransfers,
  postStockTransfer,
  updateStockTransfer,
  type TransferActor,
} from './transfers.service.js';

export const listStockTransfersSchemas = { query: StockTransferQuerySchema };
export const stockTransferSchemas = { params: IdParamsSchema };
export const createStockTransferSchemas = { body: SaveStockTransferRequestSchema };
export const updateStockTransferSchemas = { params: IdParamsSchema, body: SaveStockTransferRequestSchema };
export const cancelStockTransferSchemas = { params: IdParamsSchema, body: CancelStockTransferRequestSchema };

export function stockTransfersController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const actorOf = (req: Request): TransferActor => ({
    ...auditActor(req),
    canReleaseQuarantine: signedIn(req).permissions.includes('batches.block'),
  });
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listStockTransfersSchemas);
      res.json(await listStockTransfers(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockTransferSchemas);
      res.json(await getStockTransfer(db, branchOf(req), params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createStockTransferSchemas);
      res.status(201).json(await createStockTransfer(db, actorOf(req), branchOf(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateStockTransferSchemas);
      res.json(await updateStockTransfer(db, actorOf(req), branchOf(req), params.id, body));
    },

    async post(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, stockTransferSchemas);
      res.json(await postStockTransfer(db, actorOf(req), branchOf(req), params.id));
    },

    async cancel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, cancelStockTransferSchemas);
      res.json(await cancelStockTransfer(db, auditActor(req), branchOf(req), params.id, body));
    },
  };
}
