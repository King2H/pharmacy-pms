import { DeleteSettingQuerySchema, PutSettingRequestSchema, SettingParamsSchema } from '@pms/shared';
import type { Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import { auditActor, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import { clearSetting, describeSettings, writeSetting } from './settings.service.js';

export const putSettingSchemas = { params: SettingParamsSchema, body: PutSettingRequestSchema };
export const deleteSettingSchemas = { params: SettingParamsSchema, query: DeleteSettingQuerySchema };

export function settingsController(db: Queryable) {
  // A branch value is always for the session's branch, never one named in the request.
  const scopeBranch = (req: Request, scope: 'organization' | 'branch') =>
    scope === 'branch' ? signedIn(req).branch.id : null;

  return {
    async list(req: Request, res: Response): Promise<void> {
      res.json(await describeSettings(db, signedIn(req).branch.id));
    },

    async put(req: Request, res: Response): Promise<void> {
      const { params, body } = valid(req, putSettingSchemas);
      const session = signedIn(req);
      await writeSetting(db, {
        key: params.key,
        value: body.value,
        branchId: scopeBranch(req, body.scope),
        actor: auditActor(req),
      });
      res.json(await describeSettings(db, session.branch.id));
    },

    async remove(req: Request, res: Response): Promise<void> {
      const { params, query } = valid(req, deleteSettingSchemas);
      await clearSetting(db, { key: params.key, branchId: scopeBranch(req, query.scope), actor: auditActor(req) });
      res.json(await describeSettings(db, signedIn(req).branch.id));
    },
  };
}
