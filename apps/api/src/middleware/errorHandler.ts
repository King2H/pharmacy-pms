import type { NextFunction, Request, Response } from 'express';
import type { ErrorResponse } from '@pms/shared';
import type { Logger } from 'pino';
import { AppError, NotFoundError } from '../lib/errors.js';

/** Errors from express.json(): malformed or oversized bodies. */
function bodyParserError(err: unknown): AppError | undefined {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed') return new AppError('MALFORMED_JSON', 'The request body is not valid JSON');
  if (type === 'entity.too.large') return new AppError('PAYLOAD_TOO_LARGE', 'The request body is too large');
  return undefined;
}

/**
 * A refusal by the database's business-day lock (migration 0032): a document dated into a closed day. The API dates
 * documents on the open day, so this is reached only by a race the lock lost or a date typed in.
 */
function databaseError(err: unknown): AppError | undefined {
  const { code, constraint } = (err ?? {}) as { code?: unknown; constraint?: unknown };
  if (code === '23514' && constraint === 'day_closed') {
    return new AppError('DAY_CLOSED', 'That business day is closed');
  }
  return undefined;
}

/** For addresses no route answered. */
export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`No such address: ${req.method} ${req.path}`));
}

/** Turns every error into the error envelope (docs/api-errors.md). Unexpected errors are logged, not shown. */
export function errorHandler(log: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    let known = err instanceof AppError ? err : (bodyParserError(err) ?? databaseError(err));
    if (!known) {
      log.error({ err }, 'unexpected error');
      known = new AppError('INTERNAL_ERROR', 'An unexpected error occurred');
    }
    const body: ErrorResponse = {
      error: { code: known.code, message: known.message, details: known.details, requestId: req.requestId },
    };
    // Lockouts and rate limits say when to try again, in the header clients and proxies understand too.
    const retryAfter = known.details.retryAfterSeconds;
    if (typeof retryAfter === 'number') res.set('Retry-After', String(retryAfter));
    res.status(known.status).json(body);
  };
}
