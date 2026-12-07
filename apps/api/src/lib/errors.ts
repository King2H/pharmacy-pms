import { ERROR_CODES, type ErrorCode } from '@pms/shared';

/**
 * A failure the API reports to the client with a registered code (packages/shared ERROR_CODES). Services
 * and domain code throw these; the error handler turns them into the error envelope. Never answer with
 * `res.status(...).json(...)` for an error.
 */
export class AppError extends Error {
  override name = 'AppError';
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = ERROR_CODES[code].status;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('VALIDATION_FAILED', message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super('NOT_FOUND', message, details);
  }
}
