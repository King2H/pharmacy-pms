import type { SetupRequest, SetupStatusResponse } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditEvent, SYSTEM_ACTOR } from '../audit/audit.service.js';
import { defaultLocations } from './organization.policy.js';
import {
  insertBranch,
  insertLocations,
  insertOrganization,
  organizationExists,
  type BranchRow,
  type LocationRow,
} from './organization.repository.js';

export interface SetupResult {
  organizationId: string;
  branch: BranchRow;
  locations: LocationRow[];
}

/** Use case: has this installation been set up? */
export async function getSetupStatus(db: Queryable): Promise<SetupStatusResponse> {
  return { configured: await organizationExists(db) };
}

/**
 * Use case: set up a fresh installation (#17): the organization, its first branch and that branch's default
 * locations, all or nothing. No demo data. Refused once the organization exists.
 */
export async function setupInstallation(db: Queryable, input: SetupRequest): Promise<SetupResult> {
  return withTransaction(db, async (tx) => {
    const organizationId = await insertOrganization(tx, input.organization);
    if (organizationId === null) {
      throw new AppError('ALREADY_SET_UP', 'This installation is already set up');
    }
    const branch = await insertBranch(tx, input.branch);
    const locations = await insertLocations(tx, branch.id, defaultLocations());
    await recordAuditEvent(tx, {
      actor: SYSTEM_ACTOR,
      action: 'installation.set_up',
      entityId: organizationId,
      data: { branchCode: branch.code },
    });
    return { organizationId, branch, locations };
  });
}
