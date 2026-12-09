import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import pino, { type DestinationStream, type Logger } from 'pino';
import roll from 'pino-roll';

/**
 * The API's log: one JSON line per event on standard output (Docker keeps and rotates it), and optionally
 * daily files in LOG_DIR. A line written while serving a request carries its request ID. Passwords, tokens,
 * cookies and patient contact details are blanked wherever they appear, up to two levels deep.
 */
const SECRET_KEYS = [
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'pin',
  'pinHash',
  'token',
  'csrfToken',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  'x-csrf-token',
  'phone',
  'email',
  'idNumber',
];
// Keys that are not plain identifiers (header names) are written in bracket notation, as pino's paths require.
const pathPart = (key: string) => (/^[A-Za-z_]\w*$/.test(key) ? `.${key}` : `["${key}"]`);
const REDACT = SECRET_KEYS.flatMap((key) => {
  const part = pathPart(key);
  return [part.startsWith('.') ? key : part, `*${part}`, `*.*${part}`];
});

const requestIds = new AsyncLocalStorage<string>();

/** Runs `fn` (the rest of a request) with `requestId` on every log line written meanwhile. */
export function withRequestId<T>(requestId: string, fn: () => T): T {
  return requestIds.run(requestId, fn);
}

export interface LogOptions {
  level: string;
  /** Daily rotated files, in addition to standard output. */
  dir?: string;
  keepDays?: number;
}

/** Standard output, plus daily files in `dir` (the newest `keepDays` kept) when it is set. */
export async function logDestination(options: LogOptions): Promise<DestinationStream> {
  const stdout = pino.destination({ dest: 1, sync: false });
  if (!options.dir) return stdout;
  const files = await roll({
    file: join(options.dir, 'api'),
    extension: '.log',
    frequency: 'daily',
    dateFormat: 'yyyy-MM-dd',
    mkdir: true,
    limit: { count: options.keepDays ?? 30 },
  });
  return pino.multistream([{ stream: stdout }, { stream: files }]);
}

export function createLogger(options: LogOptions, stream: DestinationStream): Logger {
  return pino(
    {
      level: options.level,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT, censor: '[redacted]' },
      mixin: () => {
        const requestId = requestIds.getStore();
        return requestId ? { requestId } : {};
      },
    },
    stream,
  );
}

/** Tests log nothing unless they pass their own logger. */
export const silentLogger = pino({ level: 'silent' });
