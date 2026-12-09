import { argon2, randomBytes, randomInt, timingSafeEqual, type Argon2Parameters } from 'node:crypto';

/**
 * Argon2id for passwords and PINs (Phase 1 §7.6), with Node's built-in implementation (no native package).
 * Hashes are stored as PHC strings, `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`, which carry their own
 * parameters: raising the cost later does not invalidate stored hashes.
 */

/** OWASP's recommended minimum for Argon2id: 19 MiB, 2 passes, 1 lane. About 50 ms per hash. */
export const HASH_COST = { memory: 19_456, passes: 2, parallelism: 1 } as const;
const SALT_BYTES = 16;
const TAG_BYTES = 32;

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export function argon2id(parameters: Argon2Parameters): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', parameters, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashSecret(secret: string): Promise<string> {
  const nonce = randomBytes(SALT_BYTES);
  const tag = await argon2id({ message: secret, nonce, tagLength: TAG_BYTES, ...HASH_COST });
  const { memory, passes, parallelism } = HASH_COST;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(nonce)}$${b64(tag)}`;
}

/** Whether `secret` matches the stored hash. A malformed hash never matches. Constant-time comparison. */
export async function verifySecret(storedHash: string, secret: string): Promise<boolean> {
  const match = PHC.exec(storedHash);
  if (!match) return false;
  const [memory, passes, parallelism, salt, hash] = match.slice(1) as [string, string, string, string, string];
  const expected = Buffer.from(hash, 'base64');
  const actual = await argon2id({
    message: secret,
    nonce: Buffer.from(salt, 'base64'),
    tagLength: expected.length,
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
  });
  return timingSafeEqual(actual, expected);
}

/**
 * A hash of a password nobody knows. Checked when a username does not exist, so a wrong username takes as
 * long as a wrong password and does not reveal which usernames exist.
 */
export const UNKNOWN_USER_HASH = await hashSecret(randomBytes(32).toString('hex'));

/** Letters and digits that cannot be mistaken for one another when read aloud or copied by hand. */
const READABLE = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * A one-time password an administrator hands over in person, e.g. `k7mq-x2pd-9fhw-tr4c` (about 79 bits).
 * The user must replace it at the first sign-in.
 */
export function generateTemporaryPassword(): string {
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => READABLE[randomInt(READABLE.length)]).join(''),
  );
  return groups.join('-');
}
