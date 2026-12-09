import {
  AddBarcodeRequestSchema,
  CreateProductUnitRequestSchema,
  IdParamsSchema,
  ProductBarcodeParamsSchema,
  ProductUnitParamsSchema,
  UpdateProductUnitRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { addBarcode, createUnit, listUnits, removeBarcode, updateUnitEntry } from './units.service.js';

export const listUnitsSchemas = { params: IdParamsSchema };
export const createUnitSchemas = { params: IdParamsSchema, body: CreateProductUnitRequestSchema };
export const updateUnitSchemas = { params: ProductUnitParamsSchema, body: UpdateProductUnitRequestSchema };
export const addBarcodeSchemas = { params: ProductUnitParamsSchema, body: AddBarcodeRequestSchema };
export const removeBarcodeSchemas = { params: ProductBarcodeParamsSchema };

export function unitsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, listUnitsSchemas);
      res.json(await listUnits(db, params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, createUnitSchemas);
      res.status(201).json(await createUnit(db, auditActor(req), params.id, body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateUnitSchemas);
      res.json(await updateUnitEntry(db, auditActor(req), params.id, params.unitId, body));
    },

    async addBarcode(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, addBarcodeSchemas);
      res.status(201).json(await addBarcode(db, auditActor(req), params.id, params.unitId, body));
    },

    async removeBarcode(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, removeBarcodeSchemas);
      res.json(await removeBarcode(db, auditActor(req), params.id, params.unitId, params.barcodeId));
    },
  };
}
