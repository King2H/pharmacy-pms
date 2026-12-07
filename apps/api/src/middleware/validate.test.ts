import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler } from './errorHandler.js';
import { requestId } from './requestId.js';
import { silentLogger } from '../lib/log.js';
import { valid, validate } from './validate.js';

const schemas = {
  params: z.object({ id: z.coerce.number().int().positive() }),
  query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
  body: z.object({ qty: z.int().positive(), note: z.string().max(5).optional() }),
};

const app = express();
app.use(requestId, express.json());
app.post('/items/:id', validate(schemas), (req, res) => {
  const { params, query, body } = valid(req, schemas);
  res.json({ id: params.id, page: query.page, qty: body.qty });
});
app.get('/unvalidated', (req, res) => {
  res.json(valid(req, schemas));
});
app.use(errorHandler(silentLogger));

describe('validate', () => {
  it('passes parsed, typed values with defaults and coercions to the controller', async () => {
    const res = await request(app).post('/items/7').send({ qty: 3 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: 7, page: 1, qty: 3 });
  });

  it('lists every issue from every part, each path starting with the part', async () => {
    const res = await request(app).post('/items/abc?page=0').send({ qty: -1, note: 'too long' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.issues.map((i: { path: unknown[] }) => i.path.join('.'));
    expect(paths.sort()).toEqual(['body.note', 'body.qty', 'params.id', 'query.page']);
    expect(res.body.error.details.issues[0]).toEqual({
      path: expect.any(Array),
      message: expect.any(String),
      code: expect.any(String),
    });
  });

  it('treats a missing body as empty', async () => {
    const res = await request(app).post('/items/7');
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toEqual(['body', 'qty']);
  });

  it('refuses valid() on a route that did not validate', async () => {
    const res = await request(app).get('/unvalidated');
    expect(res.status).toBe(500);
  });
});
