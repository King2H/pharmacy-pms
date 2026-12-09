import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, logDestination, withRequestId } from './log.js';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({ level: 'info' }, { write: (line: string) => void lines.push(JSON.parse(line)) });
  return { log, lines };
}

describe('the API log', () => {
  it('writes JSON lines with an ISO time and a level name', () => {
    const { log, lines } = capture();
    log.info({ port: 3000 }, 'API listening');
    expect(lines[0]).toMatchObject({
      level: 'info',
      msg: 'API listening',
      port: 3000,
      time: expect.stringMatching(/Z$/),
    });
  });

  it('adds the request ID to lines written while serving a request', () => {
    const { log, lines } = capture();
    withRequestId('abc-123', () => log.info('inside'));
    log.info('outside');
    expect(lines[0]).toMatchObject({ requestId: 'abc-123' });
    expect(lines[1]).not.toHaveProperty('requestId');
  });

  it('blanks secrets and patient contact details', () => {
    const { log, lines } = capture();
    log.info(
      { password: 'p', user: { pin: '1234', phone: '0911', name: 'Abebe' }, req: { headers: { cookie: 'sid' } } },
      'x',
    );
    expect(lines[0]).toMatchObject({
      password: '[redacted]',
      user: { pin: '[redacted]', phone: '[redacted]', name: 'Abebe' },
      req: { headers: { cookie: '[redacted]' } },
    });
  });

  it('blanks sign-in secrets, including header names with a dash', () => {
    const { log, lines } = capture();
    log.info(
      {
        newPassword: 'n',
        session: { csrfToken: 'c', passwordHash: '$argon2id$x' },
        res: { headers: { 'set-cookie': 'pms_session=abc', 'x-csrf-token': 'c' } },
      },
      'x',
    );
    expect(lines[0]).toMatchObject({
      newPassword: '[redacted]',
      session: { csrfToken: '[redacted]', passwordHash: '[redacted]' },
      res: { headers: { 'set-cookie': '[redacted]', 'x-csrf-token': '[redacted]' } },
    });
  });

  it('respects the level', () => {
    const lines: unknown[] = [];
    const log = createLogger({ level: 'warn' }, { write: (line: string) => void lines.push(line) });
    log.info('quiet');
    log.warn('loud');
    expect(lines).toHaveLength(1);
  });
});

describe('log files', () => {
  it('writes daily files in LOG_DIR as well as standard output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pms-log-'));
    try {
      const stream = await logDestination({ level: 'info', dir, keepDays: 7 });
      const log = createLogger({ level: 'info' }, stream);
      log.info({ sale: 'B01-SAL-2026-000001' }, 'to file');
      log.flush();
      await new Promise((resolve) => setTimeout(resolve, 200));
      const [file] = readdirSync(dir);
      expect(file).toMatch(/^api\.\d{4}-\d{2}-\d{2}\.1\.log$/);
      expect(readFileSync(join(dir, file as string), 'utf8')).toContain('"msg":"to file"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
