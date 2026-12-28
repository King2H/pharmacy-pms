import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { zodConfigFor } from './zodConfig.js';

describe('zodConfigFor (#181)', () => {
  it('parses without compiling in a browser only', () => {
    expect(zodConfigFor(true)).toEqual({ jitless: true });
    expect(zodConfigFor(false)).toEqual({ jitless: false });
  });

  it('leaves the faster parsers on outside a browser, as for the API', () => {
    expect(z.config().jitless).toBe(false);
  });
});
