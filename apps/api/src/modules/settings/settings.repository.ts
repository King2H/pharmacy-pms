import type { Queryable } from '../../db/tx.js';
import type { StoredSetting } from './settings.policy.js';

/** The organization's rows, and the branch's when one is given. */
export async function findSettingRows(db: Queryable, branchId: string | null): Promise<StoredSetting[]> {
  return db
    .selectFrom('setting')
    .select(['key', 'branch_id as branchId', 'value'])
    .where((eb) =>
      branchId === null
        ? eb('branch_id', 'is', null)
        : eb.or([eb('branch_id', 'is', null), eb('branch_id', '=', branchId)]),
    )
    .execute();
}

export async function upsertSetting(db: Queryable, row: StoredSetting, actorId: string | null): Promise<void> {
  await db
    .insertInto('setting')
    .values({ key: row.key, branch_id: row.branchId, value: JSON.stringify(row.value), updated_by: actorId })
    .onConflict((oc) =>
      oc
        .columns(['key', 'branch_id'])
        .doUpdateSet((eb) => ({ value: eb.ref('excluded.value'), updated_by: eb.ref('excluded.updated_by') })),
    )
    .execute();
}

export async function deleteSetting(db: Queryable, key: string, branchId: string | null): Promise<void> {
  await db
    .deleteFrom('setting')
    .where('key', '=', key)
    .where((eb) => (branchId === null ? eb('branch_id', 'is', null) : eb('branch_id', '=', branchId)))
    .execute();
}
