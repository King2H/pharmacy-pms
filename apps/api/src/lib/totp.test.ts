import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  base32Decode,
  base32Encode,
  matchTotp,
  newTotpSecret,
  otpauthUri,
  timeStep,
  totpCode,
  TOTP_STEP_SECONDS,
} from './totp.js';
import { open, seal } from './secretBox.js';

// RFC 6238 Appendix B, SHA-1: the ASCII secret "12345678901234567890"; its 8-digit values, last 6 digits.
const RFC_SECRET = Buffer.from('12345678901234567890');
const RFC_VECTORS: [seconds: number, code: string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('TOTP', () => {
  it.each(RFC_VECTORS)('matches RFC 6238 at %i s', (seconds, code) => {
    expect(totpCode(RFC_SECRET, timeStep(new Date(seconds * 1000)))).toBe(code);
  });

  it('accepts a code one step either side of now, and no further', () => {
    const at = new Date(1_800_000_000_000);
    const now = timeStep(at);
    for (const offset of [-1, 0, 1])
      expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, now + offset), at)).toBe(now + offset);
    for (const offset of [-2, 2, 10]) expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, now + offset), at)).toBeNull();
  });

  it('refuses anything that is not six digits', () => {
    const at = new Date();
    for (const code of ['', '12345', '1234567', 'abcdef', ' 12345']) expect(matchTotp(RFC_SECRET, code, at)).toBeNull();
  });

  it('round-trips base32 the way authenticator apps read it', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb-oi').toString()).toBe('foobar');
    const secret = newTotpSecret();
    expect(secret).toHaveLength(20);
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true);
    expect(() => base32Decode('not base32!')).toThrow('Not base32');
  });

  it('builds the otpauth address with the issuer and account', () => {
    const uri = new URL(otpauthUri(Buffer.from('foobar'), 'Pharmacy', 'abebe'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Pharmacy:abebe');
    expect(uri.searchParams.get('secret')).toBe('MZXW6YTBOI');
    expect(uri.searchParams.get('issuer')).toBe('Pharmacy');
    expect(uri.searchParams.get('period')).toBe(String(TOTP_STEP_SECONDS));
  });
});

describe('secret box', () => {
  const key = randomBytes(32);

  it('opens what it sealed, for the same context only', () => {
    const box = seal(key, Buffer.from('secret'), 'user-1');
    expect(box.includes(Buffer.from('secret'))).toBe(false);
    expect(open(key, box, 'user-1').toString()).toBe('secret');
    expect(() => open(key, box, 'user-2')).toThrow();
    expect(() => open(randomBytes(32), box, 'user-1')).toThrow();
  });

  it('refuses a tampered or foreign box and a wrong key size', () => {
    const box = seal(key, Buffer.from('secret'), 'user-1');
    const tampered = Buffer.from(box);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => open(key, tampered, 'user-1')).toThrow();
    expect(() => open(key, Buffer.from([2, 1, 2]), 'user-1')).toThrow('Not a sealed secret');
    expect(() => seal(randomBytes(16), Buffer.from('x'), 'user-1')).toThrow('32 bytes');
  });
});
