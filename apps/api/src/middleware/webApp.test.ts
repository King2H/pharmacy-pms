import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp, DEFAULT_AUTH } from '../app.js';
import { createDatabase } from '../db/database.js';
import { AttemptLimiter } from '../lib/attemptLimiter.js';
import { CLIENT_LIMIT } from '../modules/auth/auth.policy.js';
import { resolveTestDatabaseUrls } from '../tests/testDatabase.js';

const database = createDatabase(resolveTestDatabaseUrls(process.env).appUrl, { max: 2 });
const dir = mkdtempSync(join(tmpdir(), 'pms-web-'));
mkdirSync(join(dir, 'assets'));
writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Pharmacy PMS</title>');
writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await database.close();
});

const app = createApp({ db: database.db, webDir: dir });

describe('Serving the web app (production)', () => {
  it("answers the app's own addresses with the page, never cached", async () => {
    for (const path of ['/', '/users', '/login?next=%2Faudit']) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.text).toContain('<title>Pharmacy PMS</title>');
    }
  });

  it('serves built files, caching the hashed ones for a year', async () => {
    const asset = await request(app).get('/assets/index-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const icon = await request(app).get('/favicon.svg');
    expect(icon.status).toBe(200);
    expect(icon.headers['cache-control']).toBe('public, max-age=0');
  });

  it('answers a missing file, the API and unknown API addresses with the error envelope, not the page', async () => {
    for (const path of ['/assets/missing.js', '/robots.txt', '/api', '/api/health', '/api/v1/nowhere']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(404);
      expect(res.body.error.code, path).toBe('NOT_FOUND');
    }
    expect((await request(app).get('/api/v1/health')).body).toEqual({ status: 'ok' });
  });

  it('does not answer other methods with the page', async () => {
    expect((await request(app).post('/users')).status).toBe(404);
  });

  it('refuses to start without a built page', () => {
    expect(() => createApp({ db: database.db, webDir: join(dir, 'missing') })).toThrow(/index\.html/);
  });
});

describe('Client address behind a proxy', () => {
  class RecordingLimiter extends AttemptLimiter {
    readonly keys: string[] = [];
    override recordFailure(key: string): void {
      this.keys.push(key);
      super.recordFailure(key);
    }
  }

  async function failedSignInFrom(trustProxy: number) {
    const limiter = new RecordingLimiter(CLIENT_LIMIT);
    const proxied = createApp({ db: database.db, trustProxy, auth: { ...DEFAULT_AUTH, limiter } });
    await request(proxied)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '192.168.1.23')
      .send({ username: 'nobody', password: 'wrong password' });
    return limiter.keys;
  }

  it("counts failed sign-ins against the counter PC's address when one proxy is trusted", async () => {
    expect(await failedSignInFrom(1)).toEqual(['192.168.1.23']);
  });

  it('ignores X-Forwarded-For by default, so a client cannot pick its own address', async () => {
    const keys = await failedSignInFrom(0);
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toBe('192.168.1.23');
  });
});
