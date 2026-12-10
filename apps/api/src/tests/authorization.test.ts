import { randomUUID } from 'node:crypto';
import { PERMISSION_CODES, requiredQualifications, type PermissionCode } from '@pms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { setupInstallation } from '../modules/organization/organization.service.js';
import { operations, type ApiOperation } from '../openapi/operations.js';
import { openTestDatabases, resetBusinessData, setupRequest } from './fixtures.js';
import { addStaff, as, signIn } from './staff.js';

/**
 * The authorization matrix (#19), generated from the permission table and the operations list: every
 * endpoint that needs a permission refuses a user who has every other permission, and lets through a user who
 * has that one alone. Adding an endpoint adds its rows; nothing here is written per endpoint.
 */

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
const app = createApp({ db });
let branchId: string;
let permissionTable: string[];

beforeAll(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  permissionTable = (await db.selectFrom('permission').select('code').orderBy('code').execute()).map((r) => r.code);
});
afterAll(async () => {
  await database.close();
  await owner.close();
});

const protectedOperations = operations.filter(
  (op): op is ApiOperation & { permission: PermissionCode } => op.permission !== undefined,
);

/** The operation's address with its path parameters filled in: no such record, but a valid one. */
function address(op: ApiOperation): string {
  const values: Record<string, string> = { key: 'pos.counter_mode', kind: 'dosage-forms' };
  return op.path.replace(/\{(\w+)\}/g, (_match, name: string) => values[name] ?? randomUUID());
}

let userCounter = 0;
async function signedInWith(permissions: readonly string[], qualification?: 'pharmacist' | 'druggist') {
  userCounter += 1;
  const username = `matrix${userCounter}`;
  await addStaff(db, username, { branchIds: [branchId], permissions, qualification });
  return signIn(app, username);
}

describe('authorization matrix', () => {
  it('has a permission on every signed-in endpoint outside /auth', () => {
    const unguarded = operations.filter(
      (op) => op.auth && !op.path.startsWith('/auth/') && !op.permission && !op.everySignedInUser,
    );
    expect(unguarded.map((op) => op.operationId)).toEqual([]);
    expect(protectedOperations.length).toBeGreaterThan(0);
  });

  it('checks only permissions that exist in the permission table', () => {
    expect(permissionTable).toEqual([...PERMISSION_CODES].sort());
    for (const op of protectedOperations)
      for (const code of [op.permission, ...(op.alsoPermitted ?? [])]) expect(permissionTable).toContain(code);
  });

  const openReads = operations.filter((op) => op.everySignedInUser);

  it('opens to every signed-in user only reads that check no permission', () => {
    expect(openReads.length).toBeGreaterThan(0);
    for (const op of openReads)
      expect({ op: op.operationId, method: op.method, permission: op.permission }).toEqual({
        op: op.operationId,
        method: 'get',
        permission: undefined,
      });
  });

  it.each(openReads.map((op) => [op.operationId, op] as const))(
    'lets %s through with no permission',
    async (_id, op) => {
      const who = await signedInWith([]);
      const res = await as(app, who, op.method, address(op));
      expect(res.status, JSON.stringify(res.body)).not.toBe(403);
      expect(res.status).toBeLessThan(500);
    },
  );

  describe.each(protectedOperations.map((op) => [op.operationId, op] as const))('%s', (_id, op) => {
    const accepted: PermissionCode[] = [op.permission, ...(op.alsoPermitted ?? [])];

    it(`refuses a user with every permission but ${accepted.join(' or ')} (FORBIDDEN)`, async () => {
      const allButOne = permissionTable.filter((code) => !accepted.includes(code as PermissionCode));
      const who = await signedInWith(allButOne, 'pharmacist');
      const res = await as(app, who, op.method, address(op)).send({});
      expect({
        status: res.status,
        error: res.body.error?.code,
        permission: res.body.error?.details?.permission,
      }).toEqual({ status: 403, error: 'FORBIDDEN', permission: op.permission });
    });

    it.each(accepted)('lets through a user with %s alone', async (permission) => {
      const qualification = requiredQualifications(permission)[0] as 'pharmacist' | 'druggist' | undefined;
      const who = await signedInWith([permission], qualification);
      const res = await as(app, who, op.method, address(op)).send({});
      expect(res.status, JSON.stringify(res.body)).not.toBe(403);
    });

    if (requiredQualifications(op.permission).length > 0) {
      it(`refuses a user granted ${op.permission} without the qualification (QUALIFICATION_REQUIRED)`, async () => {
        const who = await signedInWith([op.permission]);
        const res = await as(app, who, op.method, address(op)).send({});
        expect(res.body.error?.code).toBe('QUALIFICATION_REQUIRED');
      });
    }
  });
});
