import type { Qualification } from '@pms/shared';
import { ValidationError } from '../../lib/errors.js';

/**
 * Pure: a pharmacist or druggist must have a professional licence number, after a change is applied to what
 * is stored (a change of qualification alone may rely on the licence already on record).
 */
export function checkLicence(qualification: Qualification, professionalLicenceNo: string | null): void {
  if (qualification !== 'none' && !professionalLicenceNo) {
    throw new ValidationError('A pharmacist or druggist needs a professional licence number', {
      issues: [{ path: ['body', 'professionalLicenceNo'], message: 'Required for this qualification', code: 'custom' }],
    });
  }
}

/** Pure: refuses ids that do not name an existing record, listing them at `field` of the body. */
export function checkAllFound(
  field: 'roleIds' | 'branchIds',
  requested: readonly string[],
  found: readonly string[],
): void {
  const missing = requested.filter((id) => !found.includes(id));
  if (missing.length > 0) {
    throw new ValidationError(field === 'roleIds' ? 'No such role' : 'No such active branch', {
      issues: missing.map((id) => ({
        path: ['body', field, requested.indexOf(id)],
        message: `Not found: ${id}`,
        code: 'custom',
      })),
    });
  }
}
