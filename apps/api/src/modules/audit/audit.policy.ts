import { createHash } from 'node:crypto';

/** What the first event links to. */
export const GENESIS_HASH = Buffer.alloc(32);

/** The fields of an event that its hash covers (everything but `seq`, which the database assigns). */
export interface HashedEvent {
  occurredAt: Date;
  userId: string | null;
  branchId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  data: Record<string, unknown>;
  ip: string | null;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}

/**
 * Pure: one text for a JSON value, whatever its key order: keys sorted at every level, no spaces. The value
 * first goes through JSON as the database's jsonb would keep it (undefined dropped, dates as ISO strings), so
 * the hash of what was written equals the hash of what is read back.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(JSON.parse(JSON.stringify(value))));
}

/** Pure: `sha256(prev_hash || canonical JSON of the event)` (Phase 1 §7.6). */
export function chainHash(prevHash: Buffer, event: HashedEvent): Buffer {
  // Exactly these fields, whatever else the object carries (a stored row also has seq and its hashes).
  const body = canonicalJson({
    occurredAt: event.occurredAt.toISOString(),
    userId: event.userId,
    branchId: event.branchId,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    data: event.data,
    ip: event.ip,
  });
  return createHash('sha256').update(prevHash).update(body, 'utf8').digest();
}

export type ChainProblem = 'hash_mismatch' | 'broken_link' | 'head_mismatch';

/**
 * Pure: checks one stored event against the hash of the one before it (or GENESIS_HASH). Answers the problem,
 * if any: `broken_link` when it does not point at the previous event (one was removed or reordered),
 * `hash_mismatch` when its content no longer gives its hash (it was changed).
 */
export function checkLink(
  previousHash: Buffer,
  stored: HashedEvent & { prevHash: Buffer; hash: Buffer },
): ChainProblem | null {
  if (!stored.prevHash.equals(previousHash)) return 'broken_link';
  return chainHash(stored.prevHash, stored).equals(stored.hash) ? null : 'hash_mismatch';
}
