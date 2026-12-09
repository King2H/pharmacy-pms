import type { Queryable } from '../../db/tx.js';

/** Whether the user works in the branch (and the branch is active). */
export async function worksInBranch(db: Queryable, userId: string, branchId: string): Promise<boolean> {
  const row = await db
    .selectFrom('user_branch')
    .innerJoin('branch', 'branch.id', 'user_branch.branch_id')
    .select('branch.id')
    .where('user_branch.user_id', '=', userId)
    .where('user_branch.branch_id', '=', branchId)
    .where('branch.is_active', '=', true)
    .executeTakeFirst();
  return row !== undefined;
}

export async function findQualification(db: Queryable, userId: string): Promise<string> {
  const row = await db
    .selectFrom('app_user')
    .select('qualification')
    .where('id', '=', userId)
    .executeTakeFirstOrThrow();
  return row.qualification;
}

export async function insertApproval(
  db: Queryable,
  approval: {
    branchId: string;
    permission: string;
    requestedBy: string;
    approvedBy: string;
    reason: string;
    subjectType: string | null;
    subjectId: string | null;
    details: Record<string, unknown>;
  },
): Promise<string> {
  const row = await db
    .insertInto('approval')
    .values({
      branch_id: approval.branchId,
      permission_code: approval.permission,
      requested_by: approval.requestedBy,
      approved_by: approval.approvedBy,
      reason: approval.reason,
      subject_type: approval.subjectType,
      subject_id: approval.subjectId,
      details: JSON.stringify(approval.details),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}
