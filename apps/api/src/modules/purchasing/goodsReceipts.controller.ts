import {
  CancelGoodsReceiptRequestSchema,
  CreateGoodsReceiptRequestSchema,
  GoodsReceiptQuerySchema,
  IdParamsSchema,
  PostGoodsReceiptRequestSchema,
  PurchaseHistoryQuerySchema,
  PurchaseSummaryQuerySchema,
  UpdateGoodsReceiptRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  cancelGoodsReceipt,
  createGoodsReceipt,
  getGoodsReceipt,
  listGoodsReceipts,
  postGoodsReceipt,
  updateGoodsReceipt,
} from './goodsReceipts.service.js';
import { getProductPurchaseCosts, listPurchaseHistory } from './purchaseHistory.service.js';
import { purchaseSummary } from './purchaseSummary.service.js';

export const listGoodsReceiptsSchemas = { query: GoodsReceiptQuerySchema };
export const goodsReceiptSchemas = { params: IdParamsSchema };
export const createGoodsReceiptSchemas = { body: CreateGoodsReceiptRequestSchema };
export const updateGoodsReceiptSchemas = { params: IdParamsSchema, body: UpdateGoodsReceiptRequestSchema };
export const postGoodsReceiptSchemas = { params: IdParamsSchema, body: PostGoodsReceiptRequestSchema };
export const purchaseHistorySchemas = { query: PurchaseHistoryQuerySchema };
export const purchaseSummarySchemas = { query: PurchaseSummaryQuerySchema };
export const productPurchaseCostsSchemas = { params: IdParamsSchema };
export const cancelGoodsReceiptSchemas = { params: IdParamsSchema, body: CancelGoodsReceiptRequestSchema };

export function goodsReceiptsController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listGoodsReceiptsSchemas);
      res.json(await listGoodsReceipts(db, branchOf(req), query));
    },

    async history(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, purchaseHistorySchemas);
      res.json(await listPurchaseHistory(db, branchOf(req), query));
    },

    async summary(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, purchaseSummarySchemas);
      res.json(await purchaseSummary(db, branchOf(req), query));
    },

    async productCosts(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, productPurchaseCostsSchemas);
      res.json(await getProductPurchaseCosts(db, branchOf(req), params.id));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, goodsReceiptSchemas);
      res.json(await getGoodsReceipt(db, branchOf(req), params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createGoodsReceiptSchemas);
      res.status(201).json(await createGoodsReceipt(db, auditActor(req), branchOf(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateGoodsReceiptSchemas);
      res.json(await updateGoodsReceipt(db, auditActor(req), branchOf(req), params.id, body));
    },

    async post(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, postGoodsReceiptSchemas);
      res.json(await postGoodsReceipt(db, auditActor(req), branchOf(req), params.id, body));
    },

    async cancel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, cancelGoodsReceiptSchemas);
      res.json(await cancelGoodsReceipt(db, auditActor(req), branchOf(req), params.id, body));
    },
  };
}
