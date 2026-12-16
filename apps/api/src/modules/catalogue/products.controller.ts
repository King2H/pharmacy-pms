import {
  CreateProductRequestSchema,
  IdParamsSchema,
  ProductTaxCategoryParamsSchema,
  ScheduleProductTaxCategoryRequestSchema,
  ProductQuerySchema,
  UpdateProductRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createProduct, getProduct, listProducts, updateProductEntry } from './products.service.js';
import {
  getProductTaxCategories,
  scheduleProductTaxCategory,
  withdrawProductTaxCategory,
} from './taxCategories.service.js';

export const listProductsSchemas = { query: ProductQuerySchema };
export const getProductSchemas = { params: IdParamsSchema };
export const createProductSchemas = { body: CreateProductRequestSchema };
export const updateProductSchemas = { params: IdParamsSchema, body: UpdateProductRequestSchema };
export const scheduleTaxCategorySchemas = { params: IdParamsSchema, body: ScheduleProductTaxCategoryRequestSchema };
export const withdrawTaxCategorySchemas = { params: ProductTaxCategoryParamsSchema };

const changerOf = (req: Request) => {
  const { user, branch } = signedIn(req);
  return { ...auditActor(req), userId: user.id, branchId: branch.id };
};

export function productsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listProductsSchemas);
      res.json(await listProducts(db, query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getProductSchemas);
      res.json(await getProduct(db, params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createProductSchemas);
      res.status(201).json(await createProduct(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateProductSchemas);
      res.json(await updateProductEntry(db, auditActor(req), params.id, body));
    },

    async taxCategories(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getProductSchemas);
      res.json(await getProductTaxCategories(db, signedIn(req).branch.id, params.id));
    },

    async scheduleTaxCategory(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, scheduleTaxCategorySchemas);
      res.status(201).json(await scheduleProductTaxCategory(db, changerOf(req), params.id, body));
    },

    async withdrawTaxCategory(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, withdrawTaxCategorySchemas);
      res.json(await withdrawProductTaxCategory(db, changerOf(req), params.id, params.changeId));
    },
  };
}
