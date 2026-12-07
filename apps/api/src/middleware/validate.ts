import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { ValidationError } from '../lib/errors.js';

/** Schemas for the parts of a request a route accepts, from packages/shared. */
export interface RequestSchemas {
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
}

/** The parsed request parts, typed from the schemas. */
export type ValidRequest<S extends RequestSchemas> = {
  [K in keyof S]: S[K] extends z.ZodType ? z.output<S[K]> : never;
};

const PARTS = ['params', 'query', 'body'] as const;

/**
 * Checks the request against its schemas before the controller runs. On failure: 400 VALIDATION_FAILED
 * listing every issue, each path starting with the request part ("body", "query", "params"). On success the
 * parsed values (defaults and coercions applied) are read with `valid(req, schemas)`.
 */
export function validate<S extends RequestSchemas>(schemas: S) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed: NonNullable<Request['valid']> = {};
    const issues: { path: PropertyKey[]; message: string; code: string }[] = [];
    for (const part of PARTS) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) parsed[part] = result.data;
      else {
        for (const issue of result.error.issues) {
          issues.push({ path: [part, ...issue.path], message: issue.message, code: issue.code });
        }
      }
    }
    if (issues.length > 0) {
      next(new ValidationError('The request is not valid', { issues }));
      return;
    }
    req.valid = parsed;
    next();
  };
}

/** The values validate(schemas) parsed for this request, typed from the same schemas. */
export function valid<S extends RequestSchemas>(req: Request, _schemas: S): ValidRequest<S> {
  if (!req.valid) throw new Error('valid() was called on a route without validate()');
  return req.valid as ValidRequest<S>;
}
