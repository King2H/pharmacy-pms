import { describe, expect, it } from 'vitest';
import {
  ChangePasswordRequestSchema,
  LoginRequestSchema,
  PreferencesRequestSchema,
  SetPinRequestSchema,
  SwitchUserRequestSchema,
  TurnOffTwoStepRequestSchema,
  VerifyTwoStepRequestSchema,
} from './auth.js';

describe('sign-in contracts', () => {
  it('lower-case and trim usernames, but never touch passwords', () => {
    expect(LoginRequestSchema.parse({ username: ' Abebe.K ', password: ' secret ' })).toEqual({
      username: 'abebe.k',
      password: ' secret ',
    });
    expect(LoginRequestSchema.safeParse({ username: 'ab', password: 'x' }).success).toBe(false);
    expect(LoginRequestSchema.safeParse({ username: 'abebe', password: '' }).success).toBe(false);
    expect(LoginRequestSchema.safeParse({ username: 'abebe', password: 'x', branchCode: 'b01' }).success).toBe(false);
  });

  it('take a PIN of 4 to 8 digits', () => {
    expect(SwitchUserRequestSchema.safeParse({ username: 'abebe', pin: '0123' }).success).toBe(true);
    expect(SwitchUserRequestSchema.safeParse({ username: 'abebe', pin: '123' }).success).toBe(false);
    expect(SwitchUserRequestSchema.safeParse({ username: 'abebe', pin: '123456789' }).success).toBe(false);
    expect(SetPinRequestSchema.safeParse({ password: 'x', pin: '12ab' }).success).toBe(false);
  });

  it('want a new password of at least 12 characters that differs from the current one', () => {
    const issues = (body: unknown) => ChangePasswordRequestSchema.safeParse(body).error?.issues.map((i) => i.message);
    expect(issues({ currentPassword: 'old', newPassword: 'short' })).toEqual(['At least 12 characters']);
    expect(issues({ currentPassword: 'same password', newPassword: 'same password' })).toEqual([
      'Choose a password different from the current one',
    ]);
    expect(issues({ currentPassword: 'old', newPassword: 'a long new password' })).toBeUndefined();
    expect(issues({ currentPassword: 'old', newPassword: 'x'.repeat(129) })).toEqual(['At most 128 characters']);
  });

  it('take a language, a calendar or both, and nothing else', () => {
    expect(PreferencesRequestSchema.parse({ calendar: 'gregorian' })).toEqual({ calendar: 'gregorian' });
    expect(PreferencesRequestSchema.parse({ language: 'en', calendar: 'ethiopian' })).toEqual({
      language: 'en',
      calendar: 'ethiopian',
    });
    expect(PreferencesRequestSchema.safeParse({}).error?.issues.map((i) => i.message)).toEqual([
      'Change at least one preference',
    ]);
    expect(PreferencesRequestSchema.safeParse({ language: 'fr' }).success).toBe(false);
  });
});

describe('two-step sign-in contracts (#170)', () => {
  it('take a 6-digit code or a recovery code as printed, not both', () => {
    expect(VerifyTwoStepRequestSchema.parse({ code: ' 012345 ' })).toEqual({ code: '012345' });
    expect(VerifyTwoStepRequestSchema.parse({ recoveryCode: 'abcd-efgh ijkl-mn27' })).toEqual({
      recoveryCode: 'ABCDEFGHIJKLMN27',
    });
    for (const body of [
      { code: '12345' },
      { recoveryCode: 'ABCD-EFGH' },
      { recoveryCode: 'ABCD-EFGH-IJKL-MN01' },
      {},
    ]) {
      expect(VerifyTwoStepRequestSchema.safeParse(body).success).toBe(false);
    }
    expect(VerifyTwoStepRequestSchema.safeParse({ code: '012345', recoveryCode: 'ABCDEFGHIJKLMN27' }).success).toBe(
      false,
    );
  });

  it('turning it off needs the password and a code', () => {
    expect(TurnOffTwoStepRequestSchema.safeParse({ password: 'x', code: '123456' }).success).toBe(true);
    expect(TurnOffTwoStepRequestSchema.safeParse({ code: '123456' }).success).toBe(false);
  });
});
