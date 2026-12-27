import {
  ChangePasswordRequestSchema,
  ConfirmTwoStepRequestSchema,
  RenewRecoveryCodesRequestSchema,
  SetUpTwoStepRequestSchema,
  TurnOffTwoStepRequestSchema,
  VerifyTwoStepRequestSchema,
  LoginRequestSchema,
  PreferencesRequestSchema,
  SetPinRequestSchema,
  SwitchUserRequestSchema,
} from '@pms/shared';
import type { CookieOptions, Request, Response } from 'express';
import type { Queryable } from '../../db/tx.js';
import type { AttemptLimiter } from '../../lib/attemptLimiter.js';
import { SESSION_COOKIE, signedIn } from '../../middleware/session.js';
import { valid } from '../../middleware/validate.js';
import {
  changePassword,
  describeSession,
  login,
  logout,
  setPin,
  setPreferences,
  switchUser,
  type AuthLimits,
  type ClientInfo,
  type OpenedSession,
} from './auth.service.js';
import { confirmTwoStep, renewRecoveryCodes, setUpTwoStep, turnOffTwoStep, verifyTwoStep } from './twoStep.service.js';

export interface AuthDependencies {
  db: Queryable;
  limits: AuthLimits;
  limiter: AttemptLimiter;
  cookieSecure: boolean;
  /** MFA_KEY, which seals the two-step secrets (#170). */
  twoStepKey: Buffer;
}

export const loginSchemas = { body: LoginRequestSchema };
export const switchSchemas = { body: SwitchUserRequestSchema };
export const passwordSchemas = { body: ChangePasswordRequestSchema };
export const pinSchemas = { body: SetPinRequestSchema };
export const preferencesSchemas = { body: PreferencesRequestSchema };
export const verifyTwoStepSchemas = { body: VerifyTwoStepRequestSchema };
export const setUpTwoStepSchemas = { body: SetUpTwoStepRequestSchema };
export const confirmTwoStepSchemas = { body: ConfirmTwoStepRequestSchema };
export const turnOffTwoStepSchemas = { body: TurnOffTwoStepRequestSchema };
export const renewRecoveryCodesSchemas = { body: RenewRecoveryCodesRequestSchema };

export function authController({ db, limits, limiter, cookieSecure, twoStepKey }: AuthDependencies) {
  const twoStep = { db, limits, limiter, key: twoStepKey };
  const cookie: CookieOptions = { httpOnly: true, secure: cookieSecure, sameSite: 'strict', path: '/api' };
  const client = (req: Request): ClientInfo => ({ ip: req.ip, userAgent: req.get('user-agent') });

  // Session answers carry the CSRF token: never cached by the browser or a proxy.
  const answerSession = (res: Response, { token, session }: OpenedSession) => {
    res.cookie(SESSION_COOKIE, token, { ...cookie, maxAge: limits.absoluteTimeoutHours * 3_600_000 });
    res.set('Cache-Control', 'no-store').json(session);
  };

  return {
    async login(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, loginSchemas);
      answerSession(res, await login(db, limits, limiter, body, client(req)));
    },

    async switchUser(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, switchSchemas);
      answerSession(res, await switchUser(db, limits, limiter, signedIn(req), body, client(req)));
    },

    async logout(req: Request, res: Response): Promise<void> {
      await logout(db, signedIn(req), client(req));
      res.clearCookie(SESSION_COOKIE, cookie).status(204).end();
    },

    session(req: Request, res: Response): void {
      res.set('Cache-Control', 'no-store').json(describeSession(signedIn(req)));
    },

    async changePassword(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, passwordSchemas);
      res.set('Cache-Control', 'no-store').json(await changePassword(db, signedIn(req), body, client(req)));
    },

    async setPreferences(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, preferencesSchemas);
      res.set('Cache-Control', 'no-store').json(await setPreferences(db, signedIn(req), body));
    },

    async verifyTwoStep(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, verifyTwoStepSchemas);
      res.set('Cache-Control', 'no-store').json(await verifyTwoStep(twoStep, signedIn(req), body, client(req)));
    },

    async setUpTwoStep(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, setUpTwoStepSchemas);
      res.set('Cache-Control', 'no-store').json(await setUpTwoStep(twoStep, signedIn(req), body, client(req)));
    },

    async confirmTwoStep(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, confirmTwoStepSchemas);
      res.set('Cache-Control', 'no-store').json(await confirmTwoStep(twoStep, signedIn(req), body, client(req)));
    },

    async turnOffTwoStep(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, turnOffTwoStepSchemas);
      res.set('Cache-Control', 'no-store').json(await turnOffTwoStep(twoStep, signedIn(req), body, client(req)));
    },

    async renewRecoveryCodes(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, renewRecoveryCodesSchemas);
      res.set('Cache-Control', 'no-store').json(await renewRecoveryCodes(twoStep, signedIn(req), body, client(req)));
    },

    async setPin(req: Request, res: Response): Promise<void> {
      const { body } = valid(req, pinSchemas);
      await setPin(db, signedIn(req), body, client(req));
      res.status(204).end();
    },
  };
}
