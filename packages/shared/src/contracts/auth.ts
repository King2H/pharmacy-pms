import { z } from 'zod';
import { BRANCH_CODE_PATTERN } from '../documentNumber.js';
import { PERMISSION_CODES } from '../permissions.js';

/** Lower-case letters, digits, '.', '_' and '-', 3 to 32 characters, starting with a letter or digit. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
/** A PIN is 4 to 8 digits. It only switches users at a terminal that is already signed in. */
export const PIN_PATTERN = /^\d{4,8}$/;

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_PATTERN, "3 to 32 letters, digits, '.', '_' or '-'");

/** A new password (ASVS L2: at least 12 characters, no composition rules, spaces allowed). */
export const NewPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `At most ${PASSWORD_MAX_LENGTH} characters`);

export const PinSchema = z.string().regex(PIN_PATTERN, 'A PIN is 4 to 8 digits');

/** A password as typed at sign-in: never trimmed, never checked against the rules for new passwords. */
const EnteredPasswordSchema = z.string().min(1).max(PASSWORD_MAX_LENGTH);

export const LoginRequestSchema = z.object({
  username: UsernameSchema,
  password: EnteredPasswordSchema,
  branchCode: z
    .string()
    .regex(BRANCH_CODE_PATTERN)
    .optional()
    .meta({ description: 'Needed only when the user works in more than one branch.' }),
});

export const SwitchUserRequestSchema = z.object({ username: UsernameSchema, pin: PinSchema });

export const ChangePasswordRequestSchema = z
  .object({ currentPassword: EnteredPasswordSchema, newPassword: NewPasswordSchema })
  .refine((body) => body.newPassword !== body.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from the current one',
  });

export const SetPinRequestSchema = z.object({ password: EnteredPasswordSchema, pin: PinSchema });

export const QualificationSchema = z.enum(['pharmacist', 'druggist', 'none']);

/** The signed-in session, as `POST /auth/login`, `POST /auth/switch` and `GET /auth/session` answer it. */
export const SessionResponseSchema = z
  .object({
    user: z.object({
      id: z.uuid(),
      username: z.string(),
      fullName: z.string(),
      qualification: QualificationSchema,
      language: z.enum(['am', 'en']),
      calendar: z.enum(['ethiopian', 'gregorian']),
      hasPin: z.boolean(),
      mustChangePassword: z
        .boolean()
        .meta({ description: 'Until the password is changed, every other request answers PASSWORD_CHANGE_REQUIRED.' }),
    }),
    branch: z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAm: z.string() }),
    permissions: z.array(z.enum(PERMISSION_CODES)).meta({
      description:
        'What this user may do: granted by their roles, less clinical ones their qualification does not allow.',
    }),
    csrfToken: z
      .string()
      .meta({ description: 'Send it as the X-CSRF-Token header on every POST, PUT, PATCH, DELETE.' }),
    locked: z.boolean().meta({
      description: 'Idle for longer than the lock time: unlock with POST /auth/switch (the same or another user).',
    }),
    expiresAt: z.iso.datetime().meta({ description: 'The absolute end of the session, however active it is.' }),
  })
  .meta({ id: 'SessionResponse' });

/** `PUT /auth/preferences`: the signed-in user's own language and calendar for dates. */
export const PreferencesRequestSchema = z
  .object({ language: z.enum(['am', 'en']), calendar: z.enum(['ethiopian', 'gregorian']) })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one preference');

export type PreferencesRequest = z.output<typeof PreferencesRequestSchema>;
export type LoginRequest = z.output<typeof LoginRequestSchema>;
export type SwitchUserRequest = z.output<typeof SwitchUserRequestSchema>;
export type ChangePasswordRequest = z.output<typeof ChangePasswordRequestSchema>;
export type SetPinRequest = z.output<typeof SetPinRequestSchema>;
export type Qualification = z.infer<typeof QualificationSchema>;
export type SessionResponse = z.infer<typeof SessionResponseSchema>;
