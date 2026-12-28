import { z } from 'zod';

/**
 * Zod probes `new Function` when it builds its first object schema, to compile faster parsers. In the browser the
 * Content Security Policy has no `'unsafe-eval'` (#181): the probe fails safely, but the browser still reports it as
 * a violation, on every page. So in a browser zod parses without compiling. The API, with no such policy, keeps
 * the faster parsers. This runs before any schema is built: it is the first import of the package's index.
 */
export function zodConfigFor(inBrowser: boolean): { jitless: boolean } {
  return { jitless: inBrowser };
}

z.config(zodConfigFor(typeof document !== 'undefined'));
