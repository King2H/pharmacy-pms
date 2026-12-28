import {
  AttachmentParamsSchema,
  AttachmentUploadQuerySchema,
  CreateExpenseCategoryRequestSchema,
  ExpenseCategoryQuerySchema,
  ExpenseQuerySchema,
  IdParamsSchema,
  RecordExpenseRequestSchema,
  UpdateExpenseCategoryRequestSchema,
  VoidExpenseRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { inlineDisposition } from '../../lib/contentDisposition.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  addExpenseAttachment,
  createExpenseCategory,
  type ExpenseRecorder,
  getExpense,
  getExpenseAttachment,
  listExpenseCategories,
  listExpenses,
  recordExpense,
  updateExpenseCategory,
  voidExpense,
} from './expenses.service.js';

export const listCategoriesSchemas = { query: ExpenseCategoryQuerySchema };
export const createCategorySchemas = { body: CreateExpenseCategoryRequestSchema };
export const updateCategorySchemas = { params: IdParamsSchema, body: UpdateExpenseCategoryRequestSchema };
export const listExpensesSchemas = { query: ExpenseQuerySchema };
export const byIdSchemas = { params: IdParamsSchema };
export const recordExpenseSchemas = { body: RecordExpenseRequestSchema };
export const voidExpenseSchemas = { params: IdParamsSchema, body: VoidExpenseRequestSchema };
export const addAttachmentSchemas = { params: IdParamsSchema, query: AttachmentUploadQuerySchema };
export const getAttachmentSchemas = { params: AttachmentParamsSchema };

function recorderOf(req: Request): ExpenseRecorder {
  const { permissions, user } = signedIn(req);
  return {
    userId: user.id,
    managesFinance: permissions.includes('finance.manage'),
    readsAll: permissions.includes('reports.all'),
  };
}

export function expensesController(db: Queryable, limiter: AttemptLimiter) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const userOf = (req: Request) => ({ ...auditActor(req), userId: signedIn(req).user.id });
  const clientOf = (req: Request) => ({ ip: req.ip, userAgent: req.get('user-agent') });
  return {
    async categories(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listCategoriesSchemas);
      res.json(await listExpenseCategories(db, query));
    },

    async createCategory(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createCategorySchemas);
      res.status(201).json(await createExpenseCategory(db, auditActor(req), body));
    },

    async updateCategory(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateCategorySchemas);
      res.json(await updateExpenseCategory(db, auditActor(req), params.id, body));
    },

    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listExpensesSchemas);
      res.json(await listExpenses(db, branchOf(req), query));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, byIdSchemas);
      res.json(await getExpense(db, recorderOf(req), branchOf(req), params.id));
    },

    async record(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, recordExpenseSchemas);
      const recorder = { ...recorderOf(req), actor: auditActor(req) };
      const { expense, replayed } = await recordExpense(
        db,
        { limiter, client: clientOf(req) },
        recorder,
        branchOf(req),
        body,
      );
      res.status(replayed ? 200 : 201).json(expense);
    },

    async void(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, voidExpenseSchemas);
      res.json(await voidExpense(db, userOf(req), branchOf(req), params.id, body));
    },

    async addAttachment(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, addAttachmentSchemas);
      const recorder = { ...recorderOf(req), actor: auditActor(req) };
      const { attachment, created } = await addExpenseAttachment(db, recorder, branchOf(req), params.id, {
        fileName: query.fileName,
        mediaType: req.headers['content-type'],
        content: req.body,
      });
      res.status(created ? 201 : 200).json(attachment);
    },

    async getAttachment(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getAttachmentSchemas);
      const file = await getExpenseAttachment(db, recorderOf(req), branchOf(req), params.id, params.attachmentId);
      res.set({ 'Cache-Control': 'private, no-store', 'Content-Disposition': inlineDisposition(file.fileName) });
      res.type(file.mediaType).send(file.content);
    },
  };
}
