import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../modules/auth/auth.service.js';
import { authorize } from './authorize.js';

function requestWith(granted: string[], permissions: string[]): Request {
  return { auth: { granted, permissions } as unknown as SessionContext } as Request;
}

function run(req: Request, permission: Parameters<typeof authorize>[0]) {
  const next = vi.fn();
  try {
    authorize(permission)(req, {} as Response, next);
    return { passed: next.mock.calls.length === 1 };
  } catch (error) {
    return { error: error as { code: string; details: Record<string, unknown> } };
  }
}

describe('authorize', () => {
  it('lets through a user who may use the permission', () => {
    expect(run(requestWith(['pos.sell'], ['pos.sell']), 'pos.sell')).toEqual({ passed: true });
  });

  it('refuses a permission the roles do not grant (FORBIDDEN), naming it', () => {
    const { error } = run(requestWith(['pos.sell'], ['pos.sell']), 'pos.void');
    expect(error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'pos.void' } });
  });

  it('refuses a clinical permission granted to someone without the qualification (QUALIFICATION_REQUIRED)', () => {
    const { error } = run(requestWith(['rx.dispense'], []), 'rx.dispense');
    expect(error).toMatchObject({
      code: 'QUALIFICATION_REQUIRED',
      details: { permission: 'rx.dispense', qualifications: ['pharmacist'] },
    });
  });

  it('fails loudly on a route without the session guard', () => {
    expect(() => authorize('pos.sell')({} as Request, {} as Response, vi.fn())).toThrow(/session guard/);
  });
});
