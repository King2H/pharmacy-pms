import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { requestLog } from './requestLog.js';

describe('requestLog', () => {
  it('logs the full path without the query, the status and the duration', async () => {
    const lines: Record<string, unknown>[] = [];
    const log = pino({ level: 'info' }, { write: (line: string) => void lines.push(JSON.parse(line)) });
    const app = express();
    app.use(requestLog(log));
    app.use(
      '/api/v1',
      express.Router().get('/system/clock', (_req, res) => void res.json({})),
    );
    app.get('/fail', (_req, res) => void res.status(503).end());

    await request(app).get('/api/v1/system/clock?search=amoxicillin');
    await request(app).get('/fail');

    expect(lines[0]).toMatchObject({
      level: 30,
      msg: 'request',
      method: 'GET',
      path: '/api/v1/system/clock',
      status: 200,
    });
    expect(lines[0]?.durationMs).toEqual(expect.any(Number));
    expect(JSON.stringify(lines[0])).not.toContain('amoxicillin');
    expect(lines[1]).toMatchObject({ level: 50, msg: 'request failed', status: 503 });
  });
});
