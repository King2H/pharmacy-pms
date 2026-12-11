import {
  CashMovementRequestSchema,
  CloseShiftRequestSchema,
  CreateCashDrawerRequestSchema,
  IdParamsSchema,
  OpenShiftRequestSchema,
  ShiftQuerySchema,
  UpdateCashDrawerRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  closeShift,
  createDrawer,
  currentShift,
  getShift,
  listDrawers,
  listShifts,
  moveCash,
  openShift,
  updateDrawerEntry,
  type ShiftActor,
} from './shifts.service.js';

export const listDrawersSchemas = {};
export const createDrawerSchemas = { body: CreateCashDrawerRequestSchema };
export const updateDrawerSchemas = { params: IdParamsSchema, body: UpdateCashDrawerRequestSchema };
export const listShiftsSchemas = { query: ShiftQuerySchema };
export const currentShiftSchemas = {};
export const getShiftSchemas = { params: IdParamsSchema };
export const openShiftSchemas = { body: OpenShiftRequestSchema };
export const moveCashSchemas = { params: IdParamsSchema, body: CashMovementRequestSchema };
export const closeShiftSchemas = { params: IdParamsSchema, body: CloseShiftRequestSchema };

export function shiftsController(db: Queryable) {
  const branchOf = (req: Request) => signedIn(req).branch.id;
  const actorOf = (req: Request): ShiftActor => {
    const { permissions, user } = signedIn(req);
    const managesShifts = permissions.includes('day.close');
    return {
      ...auditActor(req),
      userId: user.id,
      managesShifts,
      readsAll: managesShifts || permissions.includes('reports.all'),
    };
  };
  return {
    async drawers(req: Request, res: Response): Promise<void> {
      res.json(await listDrawers(db, branchOf(req)));
    },

    async createDrawer(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, createDrawerSchemas);
      res.status(201).json(await createDrawer(db, actorOf(req), branchOf(req), body));
    },

    async updateDrawer(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, updateDrawerSchemas);
      res.json(await updateDrawerEntry(db, actorOf(req), branchOf(req), params.id, body));
    },

    async list(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, listShiftsSchemas);
      res.json(await listShifts(db, actorOf(req), branchOf(req), query));
    },

    async current(req: Request, res: Response): Promise<void> {
      res.json(await currentShift(db, actorOf(req), branchOf(req)));
    },

    async get(req: Request, res: Response): Promise<void> {
      const { params } = valid(req, getShiftSchemas);
      res.json(await getShift(db, actorOf(req), branchOf(req), params.id));
    },

    async open(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, openShiftSchemas);
      res.status(201).json(await openShift(db, actorOf(req), branchOf(req), body));
    },

    async moveCash(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, moveCashSchemas);
      res.status(201).json(await moveCash(db, actorOf(req), branchOf(req), params.id, body));
    },

    async close(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, closeShiftSchemas);
      res.json(await closeShift(db, actorOf(req), branchOf(req), params.id, body));
    },
  };
}
