import { AuditEventQuerySchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { valid } from '../../middleware/validate.js';
import { listAuditEvents } from './audit.service.js';

export const listAuditEventSchemas = { query: AuditEventQuerySchema };

export function auditController(db: Queryable) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listAuditEventSchemas);
      res.json(await listAuditEvents(db, query));
    },
  };
}
