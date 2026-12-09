import { describe, expect, it } from 'vitest';
import { chooseBranch, sessionState } from './auth.policy.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 9, 8, 0) + minutes * 60_000);
const limits = { idleTimeoutMinutes: 480, idleLockMinutes: 5 };
const session = (now: number, lastSeen = 0, expires = 720) => ({
  now: at(now),
  lastSeenAt: at(lastSeen),
  expiresAt: at(expires),
  endedAt: null,
});

describe('sessionState', () => {
  it('is active until the lock time, then locked, then expired after the idle timeout', () => {
    expect(sessionState(session(4.9), limits)).toBe('active');
    expect(sessionState(session(5), limits)).toBe('locked');
    expect(sessionState(session(479), limits)).toBe('locked');
    expect(sessionState(session(480), limits)).toBe('expired');
  });

  it('expires at the absolute end however active the session is', () => {
    expect(sessionState(session(720, 719), limits)).toBe('expired');
    expect(sessionState(session(719, 718), limits)).toBe('active');
  });

  it('never locks when the branch turned the lock off', () => {
    expect(sessionState(session(300), { ...limits, idleLockMinutes: null })).toBe('active');
  });

  it('stays ended once ended', () => {
    expect(sessionState({ ...session(1), endedAt: at(0.5) }, limits)).toBe('ended');
  });
});

describe('chooseBranch', () => {
  const b01 = { code: 'B01' };
  const b02 = { code: 'B02' };

  it("opens the user's only branch, or the one named", () => {
    expect(chooseBranch([b01])).toEqual({ branch: b01 });
    expect(chooseBranch([b01, b02], 'B02')).toEqual({ branch: b02 });
  });

  it('says why no branch can be opened', () => {
    expect(chooseBranch([])).toEqual({ problem: 'no_branch' });
    expect(chooseBranch([b01, b02])).toEqual({ problem: 'choose_branch' });
    expect(chooseBranch([b01], 'B02')).toEqual({ problem: 'not_your_branch' });
  });
});
