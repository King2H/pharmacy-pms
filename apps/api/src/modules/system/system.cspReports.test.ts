import pino from 'pino';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDatabase } from '../../db/database.js';
import { resolveTestDatabaseUrls } from '../../tests/testDatabase.js';
import { CSP_REPORT_LIMIT } from './system.routes.js';

const database = createDatabase(resolveTestDatabaseUrls(process.env).appUrl, { max: 2 });
afterAll(() => database.close());

function appWithLog() {
  const lines: Record<string, unknown>[] = [];
  const log = pino({ level: 'warn' }, { write: (line: string) => void lines.push(JSON.parse(line)) });
  return { app: createApp({ db: database.db, log }), violations: () => lines.filter((l) => l.csp) };
}

const legacy = {
  'csp-report': {
    'document-uri': 'https://pms.local/patients?search=Abebe',
    'violated-directive': 'style-src-elem',
    'effective-directive': 'style-src-elem',
    'blocked-uri': 'inline',
    'line-number': 3,
    disposition: 'enforce',
  },
};

describe('POST /api/v1/csp-reports (#181)', () => {
  it('logs a report in the older format, with no session and no search terms', async () => {
    const { app, violations } = appWithLog();
    const res = await request(app)
      .post('/api/v1/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(JSON.stringify(legacy));
    expect(res.status).toBe(204);
    expect(violations()).toEqual([
      expect.objectContaining({
        level: 40,
        msg: 'Content Security Policy violation',
        csp: {
          document: 'https://pms.local/patients',
          directive: 'style-src-elem',
          blocked: 'inline',
          source: null,
          line: 3,
          disposition: 'enforce',
        },
      }),
    ]);
    expect(JSON.stringify(violations())).not.toContain('Abebe');
  });

  it('logs each violation of a Reporting API list', async () => {
    const { app, violations } = appWithLog();
    const res = await request(app)
      .post('/api/v1/csp-reports')
      .set('Content-Type', 'application/reports+json')
      .send(
        JSON.stringify([
          { type: 'csp-violation', body: { documentURL: 'https://pms.local/', effectiveDirective: 'img-src' } },
          { type: 'csp-violation', body: { documentURL: 'https://pms.local/', effectiveDirective: 'font-src' } },
        ]),
      );
    expect(res.status).toBe(204);
    expect(violations().map((l) => (l.csp as { directive: string }).directive)).toEqual(['img-src', 'font-src']);
  });

  it('refuses what is not a report, and a body over 16 KB', async () => {
    const { app } = appWithLog();
    const wrong = await request(app)
      .post('/api/v1/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(JSON.stringify({ hello: 'world' }));
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('VALIDATION_FAILED');

    const big = await request(app)
      .post('/api/v1/csp-reports')
      .set('Content-Type', 'application/csp-report')
      .send(JSON.stringify({ 'csp-report': { 'source-file': 'x'.repeat(17_000) } }));
    expect(big.status).toBe(413);
  });

  it('stops logging a computer that sends more than the limit in a minute', async () => {
    const { app, violations } = appWithLog();
    for (let i = 0; i < CSP_REPORT_LIMIT.maxFailures + 5; i += 1) {
      const res = await request(app)
        .post('/api/v1/csp-reports')
        .set('Content-Type', 'application/csp-report')
        .send(JSON.stringify(legacy));
      expect(res.status).toBe(204);
    }
    expect(violations()).toHaveLength(CSP_REPORT_LIMIT.maxFailures);
  });
});
