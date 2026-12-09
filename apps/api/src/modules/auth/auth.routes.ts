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
        guard({ allowLocked: true, allowPasswordChange: true, activity: false }),
        controller.session,
      )
      .post(
        '/auth/switch',
        guard({ allowLocked: true, allowPasswordChange: true }),
        validate(switchSchemas),
        controller.switchUser,
      )
      .post('/auth/logout', guard({ allowLocked: true, allowPasswordChange: true }), controller.logout)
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
