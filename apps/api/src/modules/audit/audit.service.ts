import { AUDIT_ACTIONS, type AuditAction, type AuditEventListResponse, type AuditEventQuery } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { chainHash, checkLink, GENESIS_HASH, type ChainProblem } from './audit.policy.js';
import {
  findChainHead,
  findEvents,
  findEventsAfter,
  findUserNames,
  hasRecentRead,
  insertAuditEvent,
  lockChainHead,
  type StoredAuditEvent,
} from './audit.repository.js';

/** Who did it, from where: the signed-in user and branch (null before sign-in or for the system), and the IP. */
export interface AuditActor {
  userId: string | null;
  branchId: string | null;
  ip: string | null;
}

export const SYSTEM_ACTOR: AuditActor = { userId: null, branchId: null, ip: null };

export interface AuditEventInput {
  actor: AuditActor;
  action: AuditAction;
  /** What it is about; the type defaults to the action's entity (AUDIT_ACTIONS). */
  entityId?: string | null;
  entityType?: string;
  /** What changed. Never passwords, PINs or tokens. */
  data?: Record<string, unknown>;
}

/**
 * Appends an event to the audit chain, in the transaction of the change it records: both commit or neither
 * does. Locks the chain until that transaction ends, so call it last, after slow work.
 */
export async function recordAuditEvent(tx: Queryable, input: AuditEventInput): Promise<string> {
  const { prevHash, occurredAt } = await lockChainHead(tx);
  const event = {
    occurredAt,
    userId: input.actor.userId,
    branchId: input.actor.branchId,
    action: input.action,
    entityType: input.entityType ?? AUDIT_ACTIONS[input.action].entity,
    entityId: input.entityId ?? null,
    data: input.data ?? {},
    ip: input.actor.ip,
  };
  return insertAuditEvent(tx, { ...event, prevHash, hash: chainHash(prevHash, event) });
}

/**
 * A read of a patient's record is recorded once per reader in this window: a screen that refetches, or the same
 * search page asked for again, adds nothing to who saw what.
 */
export const READ_AUDIT_WINDOW_MINUTES = 10;

/**
 * Records that someone read a patient's record, or a list of patients (#117, R10), in a transaction of its own,
 * after the read succeeded and before it is answered: if it cannot be recorded, the reader gets an error, not the
 * record. The same read (user, action, record and data) within READ_AUDIT_WINDOW_MINUTES is recorded once.
 * `data` must never hold patient details or search text.
 */
export async function recordRead(db: Queryable, input: AuditEventInput): Promise<void> {
  await withTransaction(db, async (tx) => {
    const read = {
      userId: input.actor.userId,
      action: input.action,
      entityId: input.entityId ?? null,
      data: input.data ?? {},
    };
    if (await hasRecentRead(tx, read, READ_AUDIT_WINDOW_MINUTES)) return;
    await recordAuditEvent(tx, input);
  });
}

/** Use case: read the audit trail, newest first (`GET /audit-events`). */
export async function listAuditEvents(db: Queryable, query: AuditEventQuery): Promise<AuditEventListResponse> {
  const rows = await findEvents(db, query);
  const page = rows.slice(0, query.limit);
  const names = await findUserNames(db, [...new Set(page.flatMap((row) => (row.userId ? [row.userId] : [])))]);
  return {
    events: page.map((row: StoredAuditEvent) => ({
      ...row,
      userName: row.userId ? (names.get(row.userId) ?? null) : null,
      occurredAt: row.occurredAt.toISOString(),
      prevHash: row.prevHash.toString('hex'),
      hash: row.hash.toString('hex'),
    })),
    nextBefore: rows.length > query.limit ? (page.at(-1)?.seq ?? null) : null,
  };
}

export interface ChainReport {
  ok: boolean;
  /** Events checked, up to the first problem. */
  checked: number;
  /** The last event's number; null when there is none. */
  lastSeq: string | null;
  problem?: { seq: string | null; problem: ChainProblem };
}

/**
 * Use case: recompute every hash and link of the audit chain, from the first event, and compare the last with
 * the head (events cut off the end). Stops at the first problem. Reads one consistent snapshot, so events
 * written meanwhile are not half-seen. `npm run audit:verify`.
 */
export async function verifyAuditChain(db: Queryable, options: { batchSize?: number } = {}): Promise<ChainReport> {
  const batchSize = options.batchSize ?? 1000;
  const check = async (tx: Queryable): Promise<ChainReport> => {
    const head = await findChainHead(tx);
    let previous: Buffer = GENESIS_HASH;
    let lastSeq: string | null = null;
    let checked = 0;
    for (;;) {
      const batch = await findEventsAfter(tx, lastSeq, batchSize);
      for (const event of batch) {
        const problem = checkLink(previous, event);
        if (problem) return { ok: false, checked, lastSeq, problem: { seq: event.seq, problem } };
        previous = event.hash;
        lastSeq = event.seq;
        checked += 1;
      }
      if (batch.length < batchSize) break;
    }
    if (head.seq !== lastSeq || !head.hash.equals(previous)) {
      return { ok: false, checked, lastSeq, problem: { seq: head.seq, problem: 'head_mismatch' } };
    }
    return { ok: true, checked, lastSeq };
  };
  return db.isTransaction ? check(db) : withTransaction(db, check, { isolationLevel: 'repeatable read' });
}
