import {
  AllocateCustomerPaymentRequestSchema,
  CustomerPaymentQuerySchema,
  CustomerStatementQuerySchema,
  IdParamsSchema,
  ReceivablesQuerySchema,
  RecordCustomerPaymentRequestSchema,
  VoidCustomerPaymentRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { getCustomerCredit, getCustomerStatement } from './credit.service.js';
import {
  allocateCustomerPayment,
  getCustomerPayment,
  getCustomerPaymentReceipt,
  getOpenSales,
  getReceivables,
  listCustomerPayments,
  recordCustomerPayment,
  type PaymentRecorder,
  voidCustomerPayment,
} from './payments.service.js';

export const byIdSchemas = { params: IdParamsSchema };
export const customerStatementSchemas = { params: IdParamsSchema, query: CustomerStatementQuerySchema };
export const listPaymentsSchemas = { query: CustomerPaymentQuerySchema };
export const recordPaymentSchemas = { body: RecordCustomerPaymentRequestSchema };
export const allocatePaymentSchemas = { params: IdParamsSchema, body: AllocateCustomerPaymentRequestSchema };
export const voidPaymentSchemas = { params: IdParamsSchema, body: VoidCustomerPaymentRequestSchema };
export const receivablesSchemas = { query: ReceivablesQuerySchema };

function recorderOf(req: Request): PaymentRecorder {
  const { permissions, user } = signedIn(req);
  return {
    userId: user.id,
    managesFinance: permissions.includes('finance.manage'),
    readsAll: permissions.includes('reports.all'),
  };
}

export function receivablesController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const userOf = (req: Request) => ({ ...auditActor(req), userId: signedIn(req).user.id });
  const clientOf = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });
  return {
    async customerCredit(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getCustomerCredit(db, params.id));
    },

    async customerStatement(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, customerStatementSchemas);
      res.json(await getCustomerStatement(db, branchOf(req), params.id, query));
    },

    async openSales(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getOpenSales(db, params.id));
    },

    async receivables(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, receivablesSchemas);
      res.json(await getReceivables(db, branchOf(req), query));
    },

    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPaymentsSchemas);
      res.json(await listCustomerPayments(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getCustomerPayment(db, recorderOf(req), branchOf(req), params.id));
    },

    async receipt(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getCustomerPaymentReceipt(db, recorderOf(req), branchOf(req), params.id));
    },

    async record(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, recordPaymentSchemas);
      const recorder = { ...recorderOf(req), actor: auditActor(req) };
      const { payment, replayed } = await recordCustomerPayment(
        db,
        { limiter, client: clientOf(req) },
        recorder,
        branchOf(req),
        body,
      );
      res.status(replayed ? 200 : 201).json(payment);
    },

    async allocate(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, allocatePaymentSchemas);
      res.json(await allocateCustomerPayment(db, userOf(req), branchOf(req), params.id, body));
    },

    async void(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, voidPaymentSchemas);
      res.json(await voidCustomerPayment(db, userOf(req), branchOf(req), params.id, body));
    },
  };
}
