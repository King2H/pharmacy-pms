import {
  CreatePaymentMethodRequestSchema,
  IdParamsSchema,
  PaymentMethodQuerySchema,
  UpdatePaymentMethodRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { createPaymentMethod, listPaymentMethods, updatePaymentMethodEntry } from './paymentMethods.service.js';

export const listPaymentMethodsSchemas = { query: PaymentMethodQuerySchema };
export const createPaymentMethodSchemas = { body: CreatePaymentMethodRequestSchema };
export const updatePaymentMethodSchemas = { params: IdParamsSchema, body: UpdatePaymentMethodRequestSchema };

export function paymentMethodsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPaymentMethodsSchemas);
      res.json(await listPaymentMethods(db, query));
    },

    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPaymentMethodSchemas);
      res.status(201).json(await createPaymentMethod(db, auditActor(req), body));
    },

    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updatePaymentMethodSchemas);
      res.json(await updatePaymentMethodEntry(db, auditActor(req), params.id, body));
    },
  };
}
