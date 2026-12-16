import {
  AttachmentParamsSchema,
  AttachmentUploadQuerySchema,
  CancelPrescriptionRequestSchema,
  IdParamsSchema,
  PrescriptionQuerySchema,
  PrescriptionRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  addAttachment,
  cancelPrescriptionEntry,
  createPrescription,
  getAttachmentContent,
  getPrescription,
  listPrescriptions,
  updatePrescriptionEntry,
} from './prescriptions.service.js';

export const listPrescriptionsSchemas = { query: PrescriptionQuerySchema };
export const getPrescriptionSchemas = { params: IdParamsSchema };
export const createPrescriptionSchemas = { body: PrescriptionRequestSchema };
export const updatePrescriptionSchemas = { params: IdParamsSchema, body: PrescriptionRequestSchema };
export const cancelPrescriptionSchemas = { params: IdParamsSchema, body: CancelPrescriptionRequestSchema };
export const addAttachmentSchemas = { params: IdParamsSchema, query: AttachmentUploadQuerySchema };
export const getAttachmentSchemas = { params: AttachmentParamsSchema };

/** `inline; filename="…"; filename*=UTF-8''…`: the name as typed, with a plain fallback for old browsers. */
function disposition(fileName: string): string {
  const plain = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `inline; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function prescriptionsController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listPrescriptionsSchemas);
      res.json(await listPrescriptions(db, auditActor(req), query));
    },
    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getPrescriptionSchemas);
      res.json(await getPrescription(db, auditActor(req), params.id));
    },
    async create(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createPrescriptionSchemas);
      res.status(201).json(await createPrescription(db, auditActor(req), body));
    },
    async update(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updatePrescriptionSchemas);
      res.json(await updatePrescriptionEntry(db, auditActor(req), params.id, body));
    },
    async cancel(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, cancelPrescriptionSchemas);
      res.json(await cancelPrescriptionEntry(db, auditActor(req), params.id, body));
    },
    async addAttachment(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, addAttachmentSchemas);
      const { attachment, created } = await addAttachment(db, auditActor(req), params.id, {
        fileName: query.fileName,
        mediaType: req.headers['content-type'],
        content: req.body,
      });
      res.status(created ? 201 : 200).json(attachment);
    },
    async getAttachment(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getAttachmentSchemas);
      const file = await getAttachmentContent(db, auditActor(req), params.id, params.attachmentId);
      // A patient's document on a shared counter PC: never kept in the browser's cache.
      res.set({ 'Cache-Control': 'private, no-store', 'Content-Disposition': disposition(file.fileName) });
      res.type(file.mediaType).send(file.content);
    },
  };
}
