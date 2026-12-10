import {
  CategoryParamsSchema,
  IdParamsSchema,
  KeepPricesRequestSchema,
  ProductPriceParamsSchema,
  ProductUnitPriceParamsSchema,
  SetMarkupCapRequestSchema,
  SetPriceRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { listCaps, setCap } from './markupCaps.service.js';
import { getProductCost, keepPrices, listPriceReviews } from './priceReviews.service.js';
import { cancelScheduledPrice, listPrices, setPrice } from './prices.service.js';

export const listPricesSchemas = { params: IdParamsSchema };
export const setPriceSchemas = { params: ProductUnitPriceParamsSchema, body: SetPriceRequestSchema };
export const cancelPriceSchemas = { params: ProductPriceParamsSchema };
export const productCostSchemas = { params: IdParamsSchema };
export const keepPricesSchemas = { params: IdParamsSchema, body: KeepPricesRequestSchema };
export const setCapSchemas = { params: CategoryParamsSchema, body: SetMarkupCapRequestSchema };

export function pricingController(db: Queryable) {
  return {
    async listPrices(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, listPricesSchemas);
      res.json(await listPrices(db, params.id));
    },

    async setPrice(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, setPriceSchemas);
      res
        .status(201)
        .json(await setPrice(db, auditActor(req), signedIn(req).branch.id, params.id, params.unitId, body));
    },

    async cancelPrice(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, cancelPriceSchemas);
      res.json(await cancelScheduledPrice(db, auditActor(req), params.id, params.priceId));
    },

    async productCost(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, productCostSchemas);
      res.json(await getProductCost(db, params.id));
    },

    async listReviews(_req: Request, res: Response): Promise<void> {
      res.json(await listPriceReviews(db));
    },

    async keepPrices(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, keepPricesSchemas);
      await keepPrices(db, auditActor(req), params.id, body);
      res.status(204).end();
    },

    async listCaps(_req: Request, res: Response): Promise<void> {
      res.json(await listCaps(db));
    },

    async setCap(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, setCapSchemas);
      res.json(await setCap(db, auditActor(req), params.categoryId, body));
    },
  };
}
