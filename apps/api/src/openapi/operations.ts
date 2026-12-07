import { ClockResponseSchema, HealthResponseSchema, SetupStatusResponseSchema } from '@pms/shared';
import type { z } from 'zod';
import type { RequestSchemas } from '../middleware/validate.js';

/** One API endpoint, described from the shared contracts. Every endpoint is listed here (a test checks). */
export interface ApiOperation {
  operationId: string;
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** OpenAPI path under /api/v1, with {param} placeholders. */
  path: string;
  summary: string;
  tag: string;
  /** false for endpoints that need no sign-in. Sign-in arrives with #18. */
  auth: false;
  request?: RequestSchemas;
  responses: Record<number, { description: string; schema?: z.ZodType }>;
  /** Error statuses this endpoint can answer with, besides 500. */
  errors?: number[];
}

export const operations: ApiOperation[] = [
  {
    operationId: 'getHealth',
    method: 'get',
    path: '/health',
    summary: 'Whether the API process is up',
    tag: 'System',
    auth: false,
    responses: { 200: { description: 'The API is up', schema: HealthResponseSchema } },
  },
  {
    operationId: 'getClock',
    method: 'get',
    path: '/system/clock',
    summary: "The server's time, business date and Ethiopian date",
    tag: 'System',
    auth: false,
    responses: { 200: { description: 'The clock every counter shares', schema: ClockResponseSchema } },
  },
  {
    operationId: 'getSetupStatus',
    method: 'get',
    path: '/setup/status',
    summary: 'Whether this installation has been set up (organization and first branch)',
    tag: 'Setup',
    auth: false,
    responses: { 200: { description: 'Set up or not', schema: SetupStatusResponseSchema } },
  },
  {
    operationId: 'getOpenApi',
    method: 'get',
    path: '/openapi.json',
    summary: 'This API description (OpenAPI 3.1)',
    tag: 'System',
    auth: false,
    responses: { 200: { description: 'The OpenAPI document' } },
  },
];
