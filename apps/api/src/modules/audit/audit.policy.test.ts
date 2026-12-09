import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, chainHash, checkLink, GENESIS_HASH, type HashedEvent } from './audit.policy.js';

const event: HashedEvent = {
  occurredAt: new Date('2026-12-09T09:30:00.123Z'),
  userId: '0190a1b2-0000-7000-8000-000000000001',
  branchId: null,
  action: 'auth.login',
  entityType: 'user',
  entityId: '0190a1b2-0000-7000-8000-000000000001',
  data: { b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'ሰላም' } },
  ip: '10.0.0.7',
};

describe('canonicalJson', () => {
  it('sorts keys at every level and leaves arrays in order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it('keeps what jsonb keeps: undefined dropped, dates as ISO strings', () => {
    expect(canonicalJson({ a: undefined, b: new Date('2026-01-02T03:04:05.006Z'), c: null })).toBe(
      '{"b":"2026-01-02T03:04:05.006Z","c":null}',
    );
  });
});

describe('chainHash', () => {
  it('is sha256 of the previous hash and the canonical event', () => {
    const body = canonicalJson({ ...event, occurredAt: '2026-12-09T09:30:00.123Z' });
    const expected = createHash('sha256').update(GENESIS_HASH).update(body).digest();
    expect(chainHash(GENESIS_HASH, event)).toEqual(expected);
  });

  it('does not depend on key order, but on every field and on the previous hash', () => {
    const reordered = { ...event, data: { a: { c: 'ሰላም', d: [3, { y: 2, z: 1 }] }, b: 1 } };
    expect(chainHash(GENESIS_HASH, reordered)).toEqual(chainHash(GENESIS_HASH, event));
    expect(chainHash(GENESIS_HASH, { ...event, ip: '10.0.0.8' })).not.toEqual(chainHash(GENESIS_HASH, event));
    expect(chainHash(Buffer.alloc(32, 1), event)).not.toEqual(chainHash(GENESIS_HASH, event));
  });
});

describe('checkLink', () => {
  const hash = chainHash(GENESIS_HASH, event);

  it('accepts an event that follows the previous one and still gives its hash', () => {
    expect(checkLink(GENESIS_HASH, { ...event, prevHash: GENESIS_HASH, hash })).toBeNull();
  });

  it('ignores what a stored row carries besides the hashed fields (its seq)', () => {
    const storedRow = { ...event, seq: '42', prevHash: GENESIS_HASH, hash };
    expect(checkLink(GENESIS_HASH, storedRow)).toBeNull();
  });

  it('finds a changed event (hash_mismatch)', () => {
    const changed = { ...event, data: { ...event.data, b: 2 }, prevHash: GENESIS_HASH, hash };
    expect(checkLink(GENESIS_HASH, changed)).toBe('hash_mismatch');
  });

  it('finds a gap or reordering (broken_link)', () => {
    expect(checkLink(Buffer.alloc(32, 9), { ...event, prevHash: GENESIS_HASH, hash })).toBe('broken_link');
  });
});
