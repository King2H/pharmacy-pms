import {
  CreateSupplierCreditNoteRequestSchema,
  CreateSupplierPaymentRequestSchema,
  IdParamsSchema,
  PayablesQuerySchema,
  SupplierCreditNoteQuerySchema,
  SupplierInvoiceQuerySchema,
  SupplierPaymentQuerySchema,
  VoidPayableDocumentRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  createSupplierCreditNote,
  createSupplierPayment,
  getPayables,
  getSupplierInvoice,
  getSupplierPayment,
  listSupplierCreditNotes,
  listSupplierInvoices,
  listSupplierPayments,
  voidSupplierCreditNote,
  voidSupplierPayment,
} from './payables.service.js';

export const payablesSchemas = { query: PayablesQuerySchema };
export const listInvoicesSchemas = { query: SupplierInvoiceQuerySchema };
export const byIdSchemas = { params: IdParamsSchema };
export const listPaymentsSchemas = { query: SupplierPaymentQuerySchema };
export const createPaymentSchemas = { body: CreateSupplierPaymentRequestSchema };
export const voidSchemas = { params: IdParamsSchema, body: VoidPayableDocumentRequestSchema };
export const listCreditNotesSchemas = { query: SupplierCreditNoteQuerySchema };
export const createCreditNoteSchemas = { body: CreateSupplierCreditNoteRequestSchema };

export function payablesController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const clientOf = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });
  return {
    async payables(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, payablesSchemas);
      res.json(await getPayables(db, branchOf(req), query));
    },

    async invoices(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listInvoicesSchemas);
      res.json(await listSupplierInvoices(db, branchOf(req), query));
    },

    async invoice(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getSupplierInvoice(db, branchOf(req), params.id));
    },

    async payments(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPaymentsSchemas);
      res.json(await listSupplierPayments(db, branchOf(req), query));
    },

    async payment(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getSupplierPayment(db, branchOf(req), params.id));
    },

    async pay(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPaymentSchemas);
      const { payment, replayed } = await createSupplierPayment(
        db,
        { limiter, client: clientOf(req) },
        auditActor(req),
        branchOf(req),
        body,
      );
      res.status(replayed ? 200 : 201).json(payment);
    },

    async voidPayment(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, voidSchemas);
      res.json(await voidSupplierPayment(db, auditActor(req), branchOf(req), params.id, body));
    },

    async creditNotes(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listCreditNotesSchemas);
      res.json(await listSupplierCreditNotes(db, branchOf(req), query));
    },

    async credit(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createCreditNoteSchemas);
      const { note, replayed } = await createSupplierCreditNote(db, auditActor(req), branchOf(req), body);
      res.status(replayed ? 200 : 201).json(note);
    },

    async voidCreditNote(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, voidSchemas);
      res.json(await voidSupplierCreditNote(db, auditActor(req), branchOf(req), params.id, body));
    },
  };
}
