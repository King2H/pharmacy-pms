import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ERROR_CODES } from '@pms/shared';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDatabase } from '../db/database.js';
import { buildOpenApiDocument } from '../openapi/document.js';
import { operations } from '../openapi/operations.js';
import { OPENAPI_PATH, serializeOpenApi } from '../openapi/write.js';
import { resolveTestDatabaseUrls } from './testDatabase.js';

const database = createDatabase(resolveTestDatabaseUrls(process.env).appUrl, { max: 2 });
afterAll(() => database.close());
const app = createApp({ db: database.db });

describe('OpenAPI document', () => {
  it('is committed up to date (run `npm run openapi` after changing a contract or an operation)', () => {
    expect(readFileSync(OPENAPI_PATH, 'utf8')).toBe(serializeOpenApi());
  });

  it('is served at /api/v1/openapi.json', async () => {
    const res = await request(app).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(JSON.parse(JSON.stringify(buildOpenApiDocument())));
  });

  it('gives each operation a unique id and resolves every reference', () => {
    const ids = operations.map((op) => op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const document = JSON.stringify(buildOpenApiDocument());
    const components = Object.keys(buildOpenApiDocument().components.schemas);
    for (const [, name] of document.matchAll(/"#\/components\/schemas\/([^"]+)"/g)) {
      expect(components).toContain(name);
    }
    expect(document).not.toContain('#/$defs/');
  });

  it('describes only addresses the API answers', async () => {
    for (const op of operations.filter((o) => o.method === 'get' && !o.path.includes('{'))) {
      const res = await request(app).get(`/api/v1${op.path}`);
      const expected = op.auth ? 401 : 200;
      expect({ path: op.path, status: res.status }).toEqual({ path: op.path, status: expected });
    }
  });

  it('answers UNAUTHENTICATED without a session on every endpoint that needs one', async () => {
    for (const op of operations.filter((o) => o.auth)) {
      const path = op.path.replace('{id}', '0190a1b2-0000-7000-8000-000000000000').replace('{key}', 'pos.counter_mode');
      const res = await request(app)[op.method](`/api/v1${path}`).send({});
      expect({ op: op.operationId, code: res.body.error?.code }).toEqual({
        op: op.operationId,
        code: 'UNAUTHENTICATED',
      });
    }
  });
});

describe('error codes', () => {
  it('match docs/api-errors.md exactly, with the same statuses', () => {
    const doc = readFileSync(resolve(import.meta.dirname, '../../../../docs/api-errors.md'), 'utf8');
    const documented = Object.fromEntries(
      [...doc.matchAll(/^\| (\d{3}) \| `([A-Z_]+)` \|/gm)].map(([, status, code]) => [code, Number(status)]),
    );
    const registered = Object.fromEntries(Object.entries(ERROR_CODES).map(([code, { status }]) => [code, status]));
    expect(documented).toEqual(registered);
  });
});
