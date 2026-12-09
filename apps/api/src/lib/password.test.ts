import { describe, expect, it } from 'vitest';
import { argon2id, generateTemporaryPassword, hashSecret, HASH_COST, verifySecret } from './password.js';

describe('argon2id', () => {
  it('matches the Argon2id test vector of RFC 9106 (section 5.3)', async () => {
    const tag = await argon2id({
      message: Buffer.alloc(32, 0x01),
      nonce: Buffer.alloc(16, 0x02),
      secret: Buffer.alloc(8, 0x03),
      associatedData: Buffer.alloc(12, 0x04),
      parallelism: 4,
      tagLength: 32,
      memory: 32,
      passes: 3,
    });
    expect(tag.toString('hex')).toBe('0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
  });
});

describe('hashSecret and verifySecret', () => {
  it('store a salted PHC string that verifies only the same secret', async () => {
    const hash = await hashSecret('correct horse battery');
    const { memory, passes, parallelism } = HASH_COST;
    expect(hash.startsWith(`$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$`)).toBe(true);
    expect(hash).not.toContain('correct horse');
    expect(await hashSecret('correct horse battery')).not.toBe(hash);
    expect(await verifySecret(hash, 'correct horse battery')).toBe(true);
    expect(await verifySecret(hash, 'correct horse batterY')).toBe(false);
  });

  it('verify with the cost written in the hash, so the cost can be raised later', async () => {
    // The RFC 9106 parameters without secret and associated data, built by hand.
    const tag = await argon2id({
      message: 'pin',
      nonce: Buffer.alloc(16, 0x02),
      parallelism: 4,
      tagLength: 32,
      memory: 32,
      passes: 3,
    });
    const salt = Buffer.alloc(16, 0x02).toString('base64').replace(/=+$/, '');
    const hash = `$argon2id$v=19$m=32,t=3,p=4$${salt}$${tag.toString('base64').replace(/=+$/, '')}`;
    expect(await verifySecret(hash, 'pin')).toBe(true);
    expect(await verifySecret(hash, 'pim')).toBe(false);
  });

  it('never match a malformed hash', async () => {
    expect(await verifySecret('', 'x')).toBe(false);
    expect(await verifySecret('$argon2i$v=19$m=19456,t=2,p=1$abc$def', 'x')).toBe(false);
  });
});

describe('generateTemporaryPassword', () => {
  it('gives readable, long and different passwords', () => {
    const passwords = Array.from({ length: 50 }, generateTemporaryPassword);
    for (const password of passwords) expect(password).toMatch(/^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/);
    expect(new Set(passwords).size).toBe(50);
  });
});
