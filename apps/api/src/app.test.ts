import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createDatabase } from './db/database.js';
import { resolveTestDatabaseUrls } from './tests/testDatabase.js';

const database = createDatabase(resolveTestDatabaseUrls(process.env).appUrl, { max: 2 });
afterAll(() => database.close());
const app = createApp({ db: database.db });

describe('API application', () => {
  it('answers the health check under /api/v1', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers unknown and unversioned addresses with the error envelope', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'No such address: GET /api/health',
        details: {},
        requestId: expect.any(String),
      },
    });
  });

  it('gives every response a request ID, keeping a safe one from the client', async () => {
    const generated = await request(app).get('/api/v1/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const kept = await request(app).get('/api/nowhere').set('X-Request-Id', 'counter-2.sale_17');
    expect(kept.headers['x-request-id']).toBe('counter-2.sale_17');
    expect(kept.body.error.requestId).toBe('counter-2.sale_17');

    const replaced = await request(app).get('/api/v1/health').set('X-Request-Id', 'bad id <script>');
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends security headers and does not advertise Express', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('refuses malformed and oversized JSON bodies with their own codes', async () => {
    const malformed = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"qty": ');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('MALFORMED_JSON');

    const big = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ text: 'x'.repeat(1_100_000) }));
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
