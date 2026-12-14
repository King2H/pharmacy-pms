import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError, NotFoundError, ValidationError } from '../lib/errors.js';
import { errorHandler } from './errorHandler.js';
import { requestId } from './requestId.js';

function appThrowing(error: unknown) {
  const lines: Record<string, unknown>[] = [];
  const log = pino({ level: 'info' }, { write: (line: string) => void lines.push(JSON.parse(line)) });
  const app = express();
  app.use(requestId);
  app.get('/boom', () => {
    throw error;
  });
  app.use(errorHandler(log));
  return { app, lines };
}

describe('errorHandler', () => {
  it('answers an AppError with its registered status, code, message and details', async () => {
    const { app } = appThrowing(new ValidationError('Quantity must be positive', { field: 'qty' }));
    const res = await request(app).get('/boom');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Quantity must be positive',
      details: { field: 'qty' },
    });
  });

  it('takes the status from the code registry', () => {
    expect(new NotFoundError('No such product').status).toBe(404);
    expect(new AppError('PAYLOAD_TOO_LARGE', 'Too big').status).toBe(413);
  });

  it('hides unexpected errors from the client and logs them with the request ID', async () => {
    const { app, lines } = appThrowing(new Error('connection to 10.0.0.5 failed: password for pms'));
    const res = await request(app).get('/boom').set('X-Request-Id', 'trace-me');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', details: {}, requestId: 'trace-me' },
    });
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: 'unexpected error', err: { message: expect.stringContaining('10.0.0.5') } });
  });

  it("answers the database's refusal of a document dated into a closed business day as DAY_CLOSED", async () => {
    const refusal = Object.assign(new Error('sale: business day 2026-12-14 of the branch is closed'), {
      code: '23514',
      constraint: 'day_closed',
    });
    const res = await request(appThrowing(refusal).app).get('/boom');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'DAY_CLOSED', message: 'That business day is closed' });
    // Another check violation stays unexpected.
    const other = Object.assign(new Error('no'), { code: '23514', constraint: 'stock_balance_not_negative' });
    expect((await request(appThrowing(other).app).get('/boom')).status).toBe(500);
  });

  it('treats a thrown non-Error value as unexpected', async () => {
    const { app } = appThrowing('a string');
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
});
