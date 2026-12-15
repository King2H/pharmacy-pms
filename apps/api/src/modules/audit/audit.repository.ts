import { sql } from 'kysely';
import type { AuditEventQuery } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import type { HashedEvent } from './audit.policy.js';

/**
 * Locks the chain's head until the transaction ends, so this transaction's events follow the last committed
 * one; answers its hash and the time to give the next event. Under REPEATABLE READ or SERIALIZABLE, a head
 * moved by a concurrent transaction is a serialization failure, never a fork.
 */
export async function lockChainHead(db: Queryable): Promise<{ prevHash: Buffer; occurredAt: Date }> {
  const { rows } = await sql<{ head_hash: Buffer; event_time: Date }>`SELECT * FROM audit_chain_head()`.execute(db);
  const row = rows[0] as { head_hash: Buffer; event_time: Date };
  return { prevHash: row.head_hash, occurredAt: row.event_time };
}

export async function insertAuditEvent(
  db: Queryable,
  event: HashedEvent & { prevHash: Buffer; hash: Buffer },
): Promise<string> {
  const row = await db
    .insertInto('audit_event')
    .values({
      occurred_at: event.occurredAt,
      user_id: event.userId,
      branch_id: event.branchId,
      action: event.action,
      entity_type: event.entityType,
      entity_id: event.entityId,
      data: JSON.stringify(event.data),
      ip: event.ip,
      prev_hash: event.prevHash,
      hash: event.hash,
    })
    .returning('seq')
    .executeTakeFirstOrThrow();
  return row.seq;
}

export interface StoredAuditEvent extends HashedEvent {
  seq: string;
  prevHash: Buffer;
  hash: Buffer;
}

function eventQuery(db: Queryable) {
  return db
    .selectFrom('audit_event')
    .select([
      'seq',
      'occurred_at as occurredAt',
      'user_id as userId',
      'branch_id as branchId',
      'action',
      'entity_type as entityType',
      'entity_id as entityId',
      sql<Record<string, unknown>>`data`.as('data'),
      'ip',
      'prev_hash as prevHash',
      'hash',
    ]);
}

/** Events in chain order after `afterSeq` (null: from the first), at most `limit`. */
export async function findEventsAfter(
  db: Queryable,
  afterSeq: string | null,
  limit: number,
): Promise<StoredAuditEvent[]> {
  let query = eventQuery(db).orderBy('seq').limit(limit);
  if (afterSeq !== null) query = query.where('seq', '>', afterSeq);
  return (await query.execute()) as StoredAuditEvent[];
}

/** Newest first, filtered (GET /audit-events). Fetches one more than the page to know whether more follow. */
export async function findEvents(db: Queryable, filter: AuditEventQuery): Promise<StoredAuditEvent[]> {
  let query = eventQuery(db)
    .orderBy('seq', 'desc')
    .limit(filter.limit + 1);
  if (filter.before) query = query.where('seq', '<', filter.before);
  if (filter.from) query = query.where('occurred_at', '>=', new Date(filter.from));
  if (filter.to) query = query.where('occurred_at', '<=', new Date(filter.to));
  if (filter.userId) query = query.where('user_id', '=', filter.userId);
  if (filter.branchId) query = query.where('branch_id', '=', filter.branchId);
  if (filter.entityType) query = query.where('entity_type', '=', filter.entityType);
  if (filter.entityId) query = query.where('entity_id', '=', filter.entityId);
  if (filter.patient) {
    // Everything about one patient (#117): their record, and their prescriptions, read or changed.
    const code = filter.patient;
    query = query.where((eb) =>
      eb.or([
        eb.and([
          eb('entity_type', '=', 'patient'),
          eb(
            'entity_id',
            'in',
            eb
              .selectFrom('patient')
              .select(sql<string>`id::text`.as('id'))
              .where('code', '=', code),
          ),
        ]),
        eb.and([
          eb('entity_type', '=', 'prescription'),
          eb(
            'entity_id',
            'in',
            eb
              .selectFrom('prescription')
              .innerJoin('patient', 'patient.id', 'prescription.patient_id')
              .select(sql<string>`prescription.id::text`.as('id'))
              .where('patient.code', '=', code),
          ),
        ]),
      ]),
    );
  }
  if (filter.action) {
    const action = filter.action;
    const prefix = `${action.replaceAll('_', '\\_')}.%`; // `_` is a LIKE wildcard
    query = query.where((eb) => eb.or([eb('action', '=', action), eb('action', 'like', prefix)]));
  }
  return (await query.execute()) as StoredAuditEvent[];
}

/** Whether this user's same read (action, record and data) was recorded in the last `minutes`. */
export async function hasRecentRead(
  db: Queryable,
  read: { userId: string | null; action: string; entityId: string | null; data: Record<string, unknown> },
  minutes: number,
): Promise<boolean> {
  const row = await db
    .selectFrom('audit_event')
    .select('seq')
    .where('occurred_at', '>', sql<Date>`now() - make_interval(mins => ${minutes})`)
    .where(sql<boolean>`user_id IS NOT DISTINCT FROM ${read.userId}`)
    .where('action', '=', read.action)
    .where(sql<boolean>`entity_id IS NOT DISTINCT FROM ${read.entityId}`)
    .where(sql<boolean>`data = ${JSON.stringify(read.data)}::jsonb`)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** The full names of these users (the audit log shows who, not an id). */
export async function findUserNames(db: Queryable, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.selectFrom('app_user').select(['id', 'full_name']).where('id', 'in', userIds).execute();
  return new Map(rows.map((row) => [row.id, row.full_name]));
}

export async function findChainHead(db: Queryable): Promise<{ seq: string | null; hash: Buffer }> {
  return db.selectFrom('audit_head').select(['seq', 'hash']).executeTakeFirstOrThrow();
}
