import { ApprovalInputSchema } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTransaction } from '../../db/tx.js';
import { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, STAFF_PASSWORD, STAFF_PIN } from '../../tests/staff.js';
import { CLIENT_LIMIT } from '../auth/auth.policy.js';
import { insertBranch } from '../organization/organization.repository.js';
import { setupInstallation } from '../organization/organization.service.js';
import { recordApproval, verifyApproval } from './approvals.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const client = { ip: '10.0.0.7', userAgent: 'test' };
let limiter: AttemptLimiter;
let branchId: string;
let cashierId: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  limiter = new AttemptLimiter(CLIENT_LIMIT);
  cashierId = await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['inventory.adjust'], pin: true });
});

const input = (overrides: object = {}) =>
  ApprovalInputSchema.parse({ username: 'manager', pin: STAFF_PIN, reason: 'Count difference', ...overrides });

const approve = (overrides: object = {}, permission = 'inventory.adjust_approve' as const) =>
  verifyApproval(db, limiter, client, { requesterId: cashierId, branchId, permission, input: input(overrides) });

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => 'approved',
    (error: { code?: string; details?: { reason?: string } }) => `${error.code}:${error.details?.reason ?? ''}`,
  );

describe('verifyApproval', () => {
  it("accepts a second user's PIN or password when they may approve at this branch", async () => {
    const managerId = await addStaff(db, 'manager', {
      branchIds: [branchId],
      permissions: ['inventory.adjust_approve'],
      pin: true,
    });
    expect(await approve()).toEqual({
      approverId: managerId,
      permission: 'inventory.adjust_approve',
      reason: 'Count difference',
    });
    expect((await approve({ pin: undefined, password: STAFF_PASSWORD })).approverId).toBe(managerId);
  });

  it("refuses the requester's own credentials (same_user)", async () => {
    await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['inventory.adjust_approve'], pin: true });
    expect(await refusal(approve({ username: 'cashier' }))).toBe('APPROVAL_FAILED:same_user');
  });

  it('refuses wrong credentials, an unknown or inactive approver, and counts the failures (invalid_credentials)', async () => {
    const managerId = await addStaff(db, 'manager', {
      branchIds: [branchId],
      permissions: ['inventory.adjust_approve'],
      pin: true,
    });
    expect(await refusal(approve({ pin: '0000' }))).toBe('APPROVAL_FAILED:invalid_credentials');
    expect(await refusal(approve({ username: 'nobody' }))).toBe('APPROVAL_FAILED:invalid_credentials');
    const counted = await db
      .selectFrom('app_user')
      .select('failed_attempts')
      .where('id', '=', managerId)
      .executeTakeFirst();
    expect(counted?.failed_attempts).toBe(1);

    await addStaff(db, 'nopin', { branchIds: [branchId], permissions: ['inventory.adjust_approve'] });
    expect(await refusal(approve({ username: 'nopin' }))).toBe('APPROVAL_FAILED:invalid_credentials');

    await db.updateTable('app_user').set({ is_active: false }).where('id', '=', managerId).execute();
    expect(await refusal(approve())).toBe('APPROVAL_FAILED:invalid_credentials');
  });

  it('locks the approver out after repeated wrong PINs, like a sign-in', async () => {
    await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['inventory.adjust_approve'], pin: true });
    for (let i = 0; i < 5; i += 1) await refusal(approve({ pin: '0000' }));
    expect(await refusal(approve())).toBe('ACCOUNT_LOCKED:');
  });

  it('refuses an approver without the permission, without the qualification, or from another branch (not_permitted)', async () => {
    await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['inventory.adjust'], pin: true });
    expect(await refusal(approve())).toBe('APPROVAL_FAILED:not_permitted');

    await addStaff(db, 'druggist', { branchIds: [branchId], permissions: ['rx.controlled'], pin: true });
    expect(await refusal(approve({ username: 'druggist' }, 'rx.controlled' as never))).toBe(
      'APPROVAL_FAILED:not_permitted',
    );

    const { id: other } = await insertBranch(db, {
      code: 'B02',
      nameEn: 'Second',
      nameAm: 'ሁለተኛ',
      timeZone: 'Africa/Addis_Ababa',
    });
    await addStaff(db, 'remote', { branchIds: [other], permissions: ['inventory.adjust_approve'], pin: true });
    expect(await refusal(approve({ username: 'remote' }))).toBe('APPROVAL_FAILED:not_permitted');
  });
});

describe('audit trail', () => {
  const eventsSince = (seq: string | null) =>
    db
      .selectFrom('audit_event')
      .select(['action', 'user_id', 'entity_id', 'data'])
      .where('seq', '>', seq ?? '0')
      .orderBy('seq')
      .execute();

  it('records each refusal with its reason, and the approval with what it allowed', async () => {
    const managerId = await addStaff(db, 'manager', {
      branchIds: [branchId],
      permissions: ['inventory.adjust_approve'],
      pin: true,
    });
    const { seq } = await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow();
    await refusal(approve({ username: 'cashier' }));
    await refusal(approve({ pin: '0000' }));
    const verified = await approve();
    await withTransaction(db, (tx) => recordApproval(tx, verified, { requesterId: cashierId, branchId }));

    const events = await eventsSince(seq);
    expect(events.map((e) => [e.action, e.user_id, e.entity_id, (e.data as { reason?: string }).reason])).toEqual([
      ['approval.failed', cashierId, cashierId, 'same_user'],
      ['approval.failed', cashierId, managerId, 'invalid_credentials'],
      ['approval.granted', cashierId, managerId, 'Count difference'],
    ]);
  });
});

describe('recordApproval', () => {
  it('stores who asked, who approved, why and what for; append-only', async () => {
    await addStaff(db, 'manager', { branchIds: [branchId], permissions: ['inventory.adjust_approve'], pin: true });
    const verified = await approve();
    const subjectId = '0190a1b2-0000-7000-8000-000000000001';
    const id = await withTransaction(db, (tx) =>
      recordApproval(tx, verified, {
        requesterId: cashierId,
        branchId,
        subject: { type: 'stock_adjustment', id: subjectId },
        details: { quantity: '-3' },
      }),
    );
    const row = await db.selectFrom('approval').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      branch_id: branchId,
      permission_code: 'inventory.adjust_approve',
      requested_by: cashierId,
      approved_by: verified.approverId,
      reason: 'Count difference',
      subject_type: 'stock_adjustment',
      subject_id: subjectId,
      details: { quantity: '-3' },
    });
    expect(await pgErrorCode(db.updateTable('approval').set({ reason: 'changed' }).execute())).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('approval').execute())).toBe('42501');
  });

  it('cannot be stored with the requester as approver, whatever the code does', async () => {
    const code = await pgErrorCode(
      db
        .insertInto('approval')
        .values({
          branch_id: branchId,
          permission_code: 'inventory.adjust_approve',
          requested_by: cashierId,
          approved_by: cashierId,
          reason: 'Self',
        })
        .execute(),
    );
    expect(code).toBe('23514');
  });
});
