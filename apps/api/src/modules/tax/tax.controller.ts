import {
  IdParamsSchema,
  ScheduleTaxRateRequestSchema,
  ScheduleTaxRegimeRequestSchema,
  TaxSummaryQuerySchema,
  WithdrawTaxChangeRequestSchema,
} from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  getTaxConfiguration,
  getTaxSummary,
  scheduleTaxRate,
  scheduleTaxRegime,
  type TaxChanger,
  withdrawTaxChange,
} from './tax.service.js';

export const scheduleRegimeSchemas = { body: ScheduleTaxRegimeRequestSchema };
export const scheduleRateSchemas = { body: ScheduleTaxRateRequestSchema };
export const withdrawSchemas = { params: IdParamsSchema, body: WithdrawTaxChangeRequestSchema };
export const summarySchemas = { query: TaxSummaryQuerySchema };

export function taxController(db: Queryable, limiter: AttemptLimiter) {
  const changerOf = (req: Request): TaxChanger => {
    const { user, branch } = signedIn(req);
    return {
      actor: auditActor(req),
      userId: user.id,
      branchId: branch.id,
      limiter,
      client: { ip: req.ip, userAgent: req.get('user-agent') },
    };
  };
  const withdraw = (type: 'tax_regime' | 'tax_rate') => async (req: Request, res: Response) => {
    const { params, body } = valid(req, withdrawSchemas);
    res.json(await withdrawTaxChange(db, changerOf(req), { type, id: params.id }, body.approval));
  };
  return {
    async configuration(req: Request, res: Response): Promise<void> {
      res.json(await getTaxConfiguration(db, signedIn(req).branch.id));
    },

    async scheduleRegime(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, scheduleRegimeSchemas);
      res.status(201).json(await scheduleTaxRegime(db, changerOf(req), body));
    },

    async scheduleRate(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, scheduleRateSchemas);
      res.status(201).json(await scheduleTaxRate(db, changerOf(req), body));
    },

    withdrawRegime: withdraw('tax_regime'),
    withdrawRate: withdraw('tax_rate'),

    async summary(req: Request, res: Response): Promise<void> {
      const { query } = valid(req, summarySchemas);
      res.json(await getTaxSummary(db, query));
    },
  };
}
