import { ERROR_CODES, ErrorResponseSchema } from '@pms/shared';
import { z } from 'zod';
import { operations as allOperations, type ApiOperation } from './operations.js';

type JsonSchema = Record<string, unknown>;

/** Points zod's local `#/$defs/X` references at the document's shared `#/components/schemas/X`. */
function toComponentRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toComponentRefs);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      key === '$ref' && typeof inner === 'string'
        ? inner.replace('#/$defs/', '#/components/schemas/')
        : toComponentRefs(inner),
    ]),
  );
}

// zod writes JSON Schema 2020-12, the dialect of OpenAPI 3.1. Schemas with a `.meta({ id })` become shared
// components, referenced from where they are used.
function toSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(schema, { io, target: 'draft-2020-12' }) as JsonSchema;
  delete json.$schema;
  const { $defs, ...rest } = toComponentRefs(json) as JsonSchema & { $defs?: Record<string, JsonSchema> };
  if ($defs) Object.assign(components, $defs);
  return rest;
}

let components: Record<string, JsonSchema> = {};

function parameters(where: 'path' | 'query', schema: z.ZodType | undefined) {
  if (!schema) return [];
  const json = toSchema(schema, 'input') as { properties?: Record<string, JsonSchema>; required?: string[] };
  return Object.entries(json.properties ?? {}).map(([name, propertySchema]) => ({
    name,
    in: where,
    required: where === 'path' || (json.required ?? []).includes(name),
    schema: propertySchema,
  }));
}

function errorDescription(status: number): string {
  const codes = Object.entries(ERROR_CODES)
    .filter(([, entry]) => entry.status === status)
    .map(([code]) => `\`${code}\``);
  return `Error: ${codes.join(', ')}`;
}

function operationObject(op: ApiOperation) {
  const responses: Record<string, unknown> = {};
  const jsonBody = (schema: z.ZodType, mediaTypes: readonly string[]) =>
    Object.fromEntries(mediaTypes.map((type) => [type, { schema: toSchema(schema, 'input') }]));
  const binary = (mediaTypes: readonly string[]) =>
    Object.fromEntries(mediaTypes.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]));
  for (const [status, { description, schema, files }] of Object.entries(op.responses)) {
    responses[status] = files
      ? { description, content: binary(files) }
      : schema
        ? { description, content: { 'application/json': { schema: toSchema(schema, 'output') } } }
        : { description };
  }
  for (const status of [...(op.errors ?? []), 500]) {
    responses[String(status)] = {
      description: errorDescription(status),
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
    };
  }
  return {
    operationId: op.operationId,
    summary: op.summary,
    tags: [op.tag],
    parameters: [...parameters('path', op.request?.params), ...parameters('query', op.request?.query)],
    ...(op.request?.body
      ? {
          requestBody: {
            required: true,
            content: jsonBody(op.request.body, op.bodyMediaTypes ?? ['application/json']),
          },
        }
      : {}),
    ...(op.fileBody
      ? {
          requestBody: {
            required: true,
            description: op.fileBody.description,
            content: binary(op.fileBody.mediaTypes),
          },
        }
      : {}),
    // Public operations override the document's default (signed in) with no requirement at all.
    ...(op.permission ? { 'x-permission': [op.permission, ...(op.alsoPermitted ?? [])].join(' or ') } : {}),
    ...(op.everySignedInUser ? { 'x-permission': 'any signed-in user' } : {}),
    security: !op.auth ? [] : op.method === 'get' ? [{ sessionCookie: [] }] : [{ sessionCookie: [], csrfToken: [] }],
    responses,
  };
}

/**
 * The OpenAPI 3.1 description of /api/v1, generated from the shared zod contracts. docs/api/openapi.json is
 * this document; a test fails when the committed file is out of date (`npm run openapi` rewrites it).
 */
export function buildOpenApiDocument(operations: ApiOperation[] = allOperations) {
  components = {};
  // Registers the ErrorResponse component every error response refers to.
  toSchema(ErrorResponseSchema, 'output');
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of [...operations].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
    (paths[op.path] ??= {})[op.method] = operationObject(op);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Pharmacy PMS API',
      version: '1',
      description: 'Every address is under /api/v1. Errors use one envelope; codes are listed in docs/api-errors.md.',
    },
    servers: [{ url: '/api/v1' }],
    paths,
    security: [{ sessionCookie: [] }],
    components: {
      schemas: Object.fromEntries(Object.entries(components).sort()),
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'pms_session',
          description: 'Set by POST /auth/login; HTTP-only, SameSite=Strict.',
        },
        csrfToken: {
          type: 'apiKey',
          in: 'header',
          name: 'X-CSRF-Token',
          description: 'The csrfToken of the session; required on POST, PUT, PATCH and DELETE.',
        },
      },
    },
  };
}
