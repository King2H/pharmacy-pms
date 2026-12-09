/** Pure rules of signing in (Phase 1 §4.3, §7.6). */

/** Wrong passwords or PINs in a row before an account locks, and for how long. */
export const ACCOUNT_LOCKOUT = { maxFailures: 5, lockMinutes: 15 } as const;

/** Failed sign-ins from one computer (IP address) before it must wait, over a sliding window. */
export const CLIENT_LIMIT = { maxFailures: 20, windowSeconds: 15 * 60 } as const;

export interface SessionTimes {
  now: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  endedAt: Date | null;
}

export interface SessionLimits {
  idleTimeoutMinutes: number;
  /** The branch's `security.idle_lock_minutes`; null: never locks. */
  idleLockMinutes: number | null;
}

/**
 * - `ended`: logged out, switched away from, or ended earlier for another reason.
 * - `expired`: past its absolute end, or idle longer than the idle timeout: sign in again.
 * - `locked`: idle longer than the lock time: a PIN unlocks it.
 * - `active`.
 */
export type SessionState = 'active' | 'locked' | 'expired' | 'ended';

const MINUTE = 60_000;

export function sessionState(times: SessionTimes, limits: SessionLimits): SessionState {
  if (times.endedAt !== null) return 'ended';
  const idleMs = times.now.getTime() - times.lastSeenAt.getTime();
  if (times.now >= times.expiresAt || idleMs >= limits.idleTimeoutMinutes * MINUTE) return 'expired';
  if (limits.idleLockMinutes !== null && idleMs >= limits.idleLockMinutes * MINUTE) return 'locked';
  return 'active';
}

export interface BranchChoice<B> {
  branch?: B;
  /** Why no branch was chosen: the user works in none, or in several and named none (or a wrong one). */
  problem?: 'no_branch' | 'choose_branch' | 'not_your_branch';
}

/** The branch a sign-in opens: the one named, or the user's only branch. */
export function chooseBranch<B extends { code: string }>(
  branches: readonly B[],
  requestedCode?: string,
): BranchChoice<B> {
  if (branches.length === 0) return { problem: 'no_branch' };
  if (requestedCode !== undefined) {
    const branch = branches.find((b) => b.code === requestedCode);
    return branch ? { branch } : { problem: 'not_your_branch' };
  }
  return branches.length === 1 ? { branch: branches[0] as B } : { problem: 'choose_branch' };
}
