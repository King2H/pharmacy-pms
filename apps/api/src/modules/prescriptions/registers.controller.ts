import {
  ControlledRegisterQuerySchema,
  DispensingHistoryQuerySchema,
  IdParamsSchema,
  PrescriptionRegisterQuerySchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  controlledRegister,
  dispensingHistory,
  prescriptionRegister,
  type RegisterReader,
} from './registers.service.js';

export const controlledRegisterSchemas = { query: ControlledRegisterQuerySchema };
export const prescriptionRegisterSchemas = { query: PrescriptionRegisterQuerySchema };
export const dispensingHistorySchemas = { params: IdParamsSchema, query: DispensingHistoryQuerySchema };

function reader(req: Request): RegisterReader {
  const session = signedIn(req);
  return {
    branchId: session.branch.id,
    seesPatients: session.permissions.includes('patients.view') || session.permissions.includes('patients.manage'),
    actor: auditActor(req),
  };
}

export function registersController(db: Queryable) {
  return {
    async controlled(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, controlledRegisterSchemas);
      res.json(await controlledRegister(db, reader(req), query));
    },
    async prescriptions(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, prescriptionRegisterSchemas);
      res.json(await prescriptionRegister(db, reader(req), query));
    },
    async history(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, dispensingHistorySchemas);
      res.json(await dispensingHistory(db, reader(req), params.id, query));
    },
  };
}
