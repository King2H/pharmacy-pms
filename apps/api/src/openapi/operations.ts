import {
  ChangePasswordRequestSchema,
  ClockResponseSchema,
  HealthResponseSchema,
  LoginRequestSchema,
  SessionResponseSchema,
  SetPinRequestSchema,
  SetupStatusResponseSchema,
  SwitchUserRequestSchema,
} from '@pms/shared';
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
  /**
   * Whether the endpoint needs a session (cookie `pms_session`); unsafe methods also need `X-CSRF-Token`.
   * false: public.
   */
  auth: boolean;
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
    operationId: 'login',
    method: 'post',
    path: '/auth/login',
    summary: 'Sign in with username and password; sets the session cookie',
    tag: 'Authentication',
    auth: false,
    request: { body: LoginRequestSchema },
    responses: { 200: { description: 'Signed in', schema: SessionResponseSchema } },
    errors: [400, 401, 403, 423, 429],
  },
  {
    operationId: 'getSession',
    method: 'get',
    path: '/auth/session',
    summary: 'The signed-in session (also when locked); does not count as activity',
    tag: 'Authentication',
    auth: true,
    responses: { 200: { description: 'The session', schema: SessionResponseSchema } },
    errors: [401],
  },
  {
    operationId: 'switchUser',
    method: 'post',
    path: '/auth/switch',
    summary: 'Hand the terminal to another user, or unlock it, with a PIN',
    tag: 'Authentication',
    auth: true,
    request: { body: SwitchUserRequestSchema },
    responses: { 200: { description: 'A new session for that user', schema: SessionResponseSchema } },
    errors: [400, 401, 403, 423, 429],
  },
  {
    operationId: 'logout',
    method: 'post',
    path: '/auth/logout',
    summary: 'End the session and clear the cookie',
    tag: 'Authentication',
    auth: true,
    responses: { 204: { description: 'Signed out' } },
    errors: [401, 403],
  },
  {
    operationId: 'changePassword',
    method: 'post',
    path: '/auth/password',
    summary: "Change one's own password; ends the user's other sessions",
    tag: 'Authentication',
    auth: true,
    request: { body: ChangePasswordRequestSchema },
    responses: { 200: { description: 'Changed', schema: SessionResponseSchema } },
    errors: [400, 401, 403, 423],
  },
  {
    operationId: 'setPin',
    method: 'post',
    path: '/auth/pin',
    summary: "Set one's own PIN for quick switching, confirmed with the password",
    tag: 'Authentication',
    auth: true,
    request: { body: SetPinRequestSchema },
    responses: { 204: { description: 'The PIN is set' } },
    errors: [400, 401, 403, 423],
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
