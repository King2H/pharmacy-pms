import {
  CreateCustomerRequestSchema,
  CustomerQuerySchema,
  IdParamsSchema,
  UpdateCustomerRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createCustomer, getCustomer, listCustomers, updateCustomerEntry } from './customers.service.js';

export const listCustomersSchemas = { query: CustomerQuerySchema };
export const getCustomerSchemas = { params: IdParamsSchema };
export const createCustomerSchemas = { body: CreateCustomerRequestSchema };
export const updateCustomerSchemas = { params: IdParamsSchema, body: UpdateCustomerRequestSchema };

export function customersController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listCustomersSchemas);
      res.json(await listCustomers(db, query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getCustomerSchemas);
      res.json(await getCustomer(db, params.id));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createCustomerSchemas);
      res.status(201).json(await createCustomer(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateCustomerSchemas);
      res.json(await updateCustomerEntry(db, auditActor(req), params.id, body));
    },
  };
}
