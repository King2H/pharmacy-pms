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

/** A code from an authenticator app: 6 digits. */
export const TwoStepCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'The 6 digits from the authenticator app');
/** A recovery code as printed (four groups of four letters and digits); case, spaces and dashes do not matter. */
export const RecoveryCodeSchema = z
  .string()
  .transform((value) => value.toUpperCase().replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^[A-Z2-7]{16}$/, 'A recovery code is 16 letters and digits'));

/** `POST /auth/two-step/verify`: the second step of a sign-in, with the code or one recovery code. */
export const VerifyTwoStepRequestSchema = z.union([
  z.strictObject({ code: TwoStepCodeSchema }),
  z.strictObject({ recoveryCode: RecoveryCodeSchema }),
]);

/** `POST /auth/two-step/setup`: a new secret for the app. The password is needed except right after sign-in. */
export const SetUpTwoStepRequestSchema = z.strictObject({ password: EnteredPasswordSchema.optional() });
export const TwoStepSetupSchema = z
  .object({
    secret: z.string().meta({ description: 'Base32, to type into the app when it cannot read the QR code.' }),
    uri: z.string().meta({ description: 'The otpauth:// address to show as a QR code.' }),
  })
  .meta({ id: 'TwoStepSetup' });

/** `POST /auth/two-step/confirm`: a code from the new app; answers the recovery codes, shown only this once. */
export const ConfirmTwoStepRequestSchema = z.strictObject({ code: TwoStepCodeSchema });
export const RecoveryCodesSchema = z
  .object({
    recoveryCodes: z
      .array(z.string())
      .meta({ description: 'Ten one-time codes, shown only now: print or write them down and keep them safe.' }),
  })
  .meta({ id: 'RecoveryCodes' });

/** `POST /auth/two-step/off` (only when not required) and `POST /auth/two-step/recovery-codes`. */
export const TurnOffTwoStepRequestSchema = z.strictObject({ password: EnteredPasswordSchema, code: TwoStepCodeSchema });
export const RenewRecoveryCodesRequestSchema = z.strictObject({ password: EnteredPasswordSchema });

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
    signIn: z.enum(['password', 'pin']).meta({
      description: 'How it was opened. A PIN session is for counter work: administration needs the password.',
    }),
    secondFactor: z.enum(['code', 'setup']).nullable().meta({
      description:
        'Two-step sign-in still to do: `code` (enter it), `setup` (set up the app); null when the session is open. Until then permissions are empty.',
    }),
    twoStep: z.object({
      enabled: z.boolean(),
      required: z.boolean().meta({ description: 'Required by the roles: it cannot be turned off.' }),
      recoveryCodesLeft: z.int().min(0),
    }),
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
export type VerifyTwoStepRequest = z.output<typeof VerifyTwoStepRequestSchema>;
export type SetUpTwoStepRequest = z.output<typeof SetUpTwoStepRequestSchema>;
export type TwoStepSetup = z.infer<typeof TwoStepSetupSchema>;
export type ConfirmTwoStepRequest = z.output<typeof ConfirmTwoStepRequestSchema>;
export type RecoveryCodes = z.infer<typeof RecoveryCodesSchema>;
export type TurnOffTwoStepRequest = z.output<typeof TurnOffTwoStepRequestSchema>;
export type RenewRecoveryCodesRequest = z.output<typeof RenewRecoveryCodesRequestSchema>;
export type SessionResponse = z.infer<typeof SessionResponseSchema>;
