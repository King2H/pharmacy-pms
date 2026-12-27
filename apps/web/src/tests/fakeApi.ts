import type { SessionResponse } from '@pms/shared';
import { vi } from 'vitest';

export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Reply = { status: number; body?: unknown };
type Handler = (call: Call) => Reply | undefined;

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const fail = (status: number, code: string, details: Record<string, unknown> = {}): Reply => ({
  status,
  body: { error: { code, message: code, details, requestId: 'test' } },
});

export function session(overrides: {
  user?: Partial<SessionResponse['user']>;
  permissions?: SessionResponse['permissions'];
  locked?: boolean;
  signIn?: SessionResponse['signIn'];
  secondFactor?: SessionResponse['secondFactor'];
  twoStep?: Partial<SessionResponse['twoStep']>;
}): SessionResponse {
  return {
    user: {
      id: '00000000-0000-4000-8000-000000000001',
      username: 'abebe',
      fullName: 'Abebe Kebede',
      qualification: 'none',
      language: 'en',
      calendar: 'ethiopian',
      hasPin: true,
      mustChangePassword: false,
      ...overrides.user,
    },
    branch: { id: '00000000-0000-4000-8000-0000000000b1', code: 'B01', nameEn: 'Bole', nameAm: 'ቦሌ' },
    permissions: overrides.permissions ?? [],
    csrfToken: 'csrf-token',
    locked: overrides.locked ?? false,
    expiresAt: '2099-01-01T00:00:00.000Z',
    signIn: overrides.signIn ?? 'password',
    secondFactor: overrides.secondFactor ?? null,
    twoStep: { enabled: false, required: false, recoveryCodesLeft: 0, ...overrides.twoStep },
  };
}

/**
 * Replaces `fetch` with the given handlers (first answer wins; anything unhandled answers 404). Returns the
 * calls made, to check what the app sent.
 */
export function fakeApi(...handlers: Handler[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://localhost');
      const call: Call = {
        method: init.method ?? 'GET',
        path: url.pathname.replace(/^\/api\/v1/, '') + url.search,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: (init.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      const reply = handlers.reduce<Reply | undefined>((found, handle) => found ?? handle(call), undefined) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Not found', details: {} } },
      };
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return calls;
}

/** A handler for one method and path (the path without the query string). */
export function on(method: string, path: string, reply: Reply | ((call: Call) => Reply)): Handler {
  return (call) =>
    call.method === method && call.path.split('?')[0] === path
      ? typeof reply === 'function'
        ? reply(call)
        : reply
      : undefined;
}
