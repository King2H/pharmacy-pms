import { Router } from 'express';
import { sessionGuard } from '../../middleware/session.js';
import { validate } from '../../middleware/validate.js';
import {
  authController,
  loginSchemas,
  passwordSchemas,
  pinSchemas,
  preferencesSchemas,
  switchSchemas,
  confirmTwoStepSchemas,
  renewRecoveryCodesSchemas,
  setUpTwoStepSchemas,
  turnOffTwoStepSchemas,
  verifyTwoStepSchemas,
  type AuthDependencies,
} from './auth.controller.js';

export function authRoutes(deps: AuthDependencies): Router {
  const controller = authController(deps);
  const guard = sessionGuard(deps.db, deps.limits);
  return (
    Router()
      // Public: there is no session yet. SameSite=Strict and the JSON body keep other sites from posting it.
      .post('/auth/login', validate(loginSchemas), controller.login)
      // A locked terminal can read its state, unlock (switch) and log out; nothing else.
      .get(
        '/auth/session',
        guard({ allowLocked: true, allowPasswordChange: true, allowSecondFactor: true, activity: false }),
        controller.session,
      )
      .post(
        '/auth/switch',
        guard({ allowLocked: true, allowPasswordChange: true }),
        validate(switchSchemas),
        controller.switchUser,
      )
      .post(
        '/auth/logout',
        guard({ allowLocked: true, allowPasswordChange: true, allowSecondFactor: true }),
        controller.logout,
      )
      // Two-step sign-in (#170): the second step, and setting up the app, before the session is open.
      .post(
        '/auth/two-step/verify',
        guard({ allowPasswordChange: true, allowSecondFactor: true }),
        validate(verifyTwoStepSchemas),
        controller.verifyTwoStep,
      )
      .post(
        '/auth/two-step/setup',
        guard({ allowPasswordChange: true, allowSecondFactor: true }),
        validate(setUpTwoStepSchemas),
        controller.setUpTwoStep,
      )
      .post(
        '/auth/two-step/confirm',
        guard({ allowPasswordChange: true, allowSecondFactor: true }),
        validate(confirmTwoStepSchemas),
        controller.confirmTwoStep,
      )
      .post('/auth/two-step/off', guard(), validate(turnOffTwoStepSchemas), controller.turnOffTwoStep)
      .post(
        '/auth/two-step/recovery-codes',
        guard(),
        validate(renewRecoveryCodesSchemas),
        controller.renewRecoveryCodes,
      )
      .post(
        '/auth/password',
        guard({ allowPasswordChange: true }),
        validate(passwordSchemas),
        controller.changePassword,
      )
      .post('/auth/pin', guard(), validate(pinSchemas), controller.setPin)
      // Also before the forced password change, so the change screen can be read in the user's language.
      .put(
        '/auth/preferences',
        guard({ allowPasswordChange: true }),
        validate(preferencesSchemas),
        controller.setPreferences,
      )
  );
}
