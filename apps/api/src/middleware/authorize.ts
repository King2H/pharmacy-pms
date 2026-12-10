import type { NextFunction, Request, Response } from 'express';
import { requiredQualifications, type PermissionCode } from '@pms/shared';
import { AppError } from '../lib/errors.js';
import { signedIn } from './session.js';

/**
 * Lets the request through only if the signed-in user may use `permission`, or one of `alternatives` (after the
 * session guard). Checks
 * the permission code, never a role name: roles are configuration. A permission the roles grant but the
 * user's qualification does not allow (dispensing for a user who is not a pharmacist) answers
 * QUALIFICATION_REQUIRED; one the roles do not grant answers FORBIDDEN. Both name the permission.
 */
export function authorize(permission: PermissionCode, ...alternatives: PermissionCode[]) {
  const accepted = [permission, ...alternatives];
  return (req: Request, _res: Response, next: NextFunction): void => {
    const session = signedIn(req);
    if (accepted.some((code) => session.permissions.includes(code))) {
      next();
      return;
    }
    if (session.granted.includes(permission)) {
      throw new AppError('QUALIFICATION_REQUIRED', 'Your professional qualification does not allow this', {
        permission,
        qualifications: requiredQualifications(permission),
      });
    }
    throw new AppError(
      'FORBIDDEN',
      'You do not have permission to do this',
      alternatives.length > 0 ? { permission, anyOf: accepted } : { permission },
    );
  };
}
