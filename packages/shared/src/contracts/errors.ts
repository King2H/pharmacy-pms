import { z } from 'zod';

/**
 * Every error code the API can answer with (Phase 1 §10.1). Codes are a contract: clients branch on them, so
 * a code is never renamed or reused for another meaning. Each has exactly one HTTP status. A new code is added
 * here and to docs/api-errors.md in the same pull request (a test compares them).
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: { status: 400, description: 'The request does not match its schema; see `details.issues`.' },
  MALFORMED_JSON: { status: 400, description: 'The request body is not valid JSON.' },
  NOT_FOUND: { status: 404, description: 'No such address, or no such record.' },
  ALREADY_SET_UP: { status: 409, description: 'This installation already has its organization; setup runs once.' },
  PAYLOAD_TOO_LARGE: { status: 413, description: 'The request body is larger than the API accepts (1 MB).' },
  INTERNAL_ERROR: {
    status: 500,
    description: 'An unexpected error; the server log has the details under the `requestId`.',
  },
} as const satisfies Record<string, { status: number; description: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;

export const ValidationIssueSchema = z.object({
  /** Where the problem is, starting with the request part: ["body", "lines", 0, "qty"]. */
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
  code: z.string(),
});

/** The body of every error response. */
export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ description: 'A stable code from docs/api-errors.md; clients branch on it.' }),
      message: z.string().meta({ description: 'For people. Wording may change; never parse it.' }),
      details: z.record(z.string(), z.unknown()),
      requestId: z.string().meta({ description: 'Also in the server log, to trace a support request.' }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;
