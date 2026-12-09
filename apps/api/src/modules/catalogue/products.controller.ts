import {
  CreateProductRequestSchema,
  IdParamsSchema,
  ProductQuerySchema,
  UpdateProductRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createProduct, getProduct, listProducts, updateProductEntry } from './products.service.js';

export const listProductsSchemas = { query: ProductQuerySchema };
export const getProductSchemas = { params: IdParamsSchema };
export const createProductSchemas = { body: CreateProductRequestSchema };
export const updateProductSchemas = { params: IdParamsSchema, body: UpdateProductRequestSchema };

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
  };
}
