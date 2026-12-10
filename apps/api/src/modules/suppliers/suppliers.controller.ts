import {
  CreateSupplierRequestSchema,
  IdParamsSchema,
  SupplierImportRequestSchema,
  SupplierQuerySchema,
  UpdateSupplierRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { checkSupplierImport, importSuppliers } from './supplierImport.service.js';
import { createSupplier, getSupplier, listSuppliers, updateSupplierEntry } from './suppliers.service.js';

export const listSuppliersSchemas = { query: SupplierQuerySchema };
export const getSupplierSchemas = { params: IdParamsSchema };
export const createSupplierSchemas = { body: CreateSupplierRequestSchema };
export const updateSupplierSchemas = { params: IdParamsSchema, body: UpdateSupplierRequestSchema };
export const supplierImportSchemas = { body: SupplierImportRequestSchema };

export function suppliersController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listSuppliersSchemas);
      res.json(await listSuppliers(db, query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getSupplierSchemas);
      res.json(await getSupplier(db, params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createSupplierSchemas);
      res.status(201).json(await createSupplier(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateSupplierSchemas);
      res.json(await updateSupplierEntry(db, auditActor(req), params.id, body));
    },

    async checkImport(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, supplierImportSchemas);
      res.json(await checkSupplierImport(db, body));
    },

    async import(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, supplierImportSchemas);
      res.status(201).json(await importSuppliers(db, auditActor(req), body));
    },
  };
}
