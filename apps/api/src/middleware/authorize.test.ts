import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../modules/auth/auth.service.js';
import { authorize } from './authorize.js';

function requestWith(granted: string[], permissions: string[]): Request {
  return { auth: { granted, permissions } as unknown as SessionContext } as Request;
}

function run(req: Request, ...permissions: Parameters<typeof authorize>) {
  const next = vi.fn();
  try {
    authorize(...permissions)(req, {} as Response, next);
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

  it('lets through a user who may use any one of several permissions, and names them all when refusing', () => {
    expect(run(requestWith(['finance.manage'], ['finance.manage']), 'purchasing.manage', 'finance.manage')).toEqual({
      passed: true,
    });
    const { error } = run(requestWith(['pos.sell'], ['pos.sell']), 'purchasing.manage', 'finance.manage');
    expect(error).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'purchasing.manage', anyOf: ['purchasing.manage', 'finance.manage'] },
    });
  });

  it('fails loudly on a route without the session guard', () => {
    expect(() => authorize('pos.sell')({} as Request, {} as Response, vi.fn())).toThrow(/session guard/);
  });
});
