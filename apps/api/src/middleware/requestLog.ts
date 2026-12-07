import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

/** One log line per request when it finishes. The path only: query strings can hold search terms. */
export function requestLog(log: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
      const path = req.originalUrl.split('?')[0];
      const line = { method: req.method, path, status: res.statusCode, durationMs };
      if (res.statusCode >= 500) log.error(line, 'request failed');
      else log.info(line, 'request');
    });
    next();
  };
}
