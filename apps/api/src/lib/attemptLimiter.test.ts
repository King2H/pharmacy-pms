import { describe, expect, it } from 'vitest';
import { AttemptLimiter } from './attemptLimiter.js';
import { readCookie } from './cookies.js';

describe('AttemptLimiter', () => {
  it('blocks a key after the maximum failures in the window, until the oldest one leaves it', () => {
    let now = 0;
    const limiter = new AttemptLimiter({ maxFailures: 3, windowSeconds: 60 }, () => now);
    limiter.recordFailure('10.0.0.5');
    now = 10_000;
    limiter.recordFailure('10.0.0.5');
    expect(limiter.retryAfterSeconds('10.0.0.5')).toBe(0);
    limiter.recordFailure('10.0.0.5');
    expect(limiter.retryAfterSeconds('10.0.0.5')).toBe(50);
    expect(limiter.retryAfterSeconds('10.0.0.6')).toBe(0);

    now = 60_001; // the first failure has left the window
    expect(limiter.retryAfterSeconds('10.0.0.5')).toBe(0);
    now = 200_000;
    expect(limiter.retryAfterSeconds('10.0.0.5')).toBe(0);
  });
});

describe('readCookie', () => {
  it('finds a cookie by name among others', () => {
    expect(readCookie('a=1; pms_session=abc.def; b=2', 'pms_session')).toBe('abc.def');
    expect(readCookie('pms_session_old=x', 'pms_session')).toBeUndefined();
    expect(readCookie('pms_session=', 'pms_session')).toBeUndefined();
    expect(readCookie(undefined, 'pms_session')).toBeUndefined();
  });
});
