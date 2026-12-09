import { describe, expect, it } from 'vitest';
import {
  ApprovalInputSchema,
  CreateRoleRequestSchema,
  CreateUserRequestSchema,
  UpdateRoleRequestSchema,
  UpdateUserRequestSchema,
} from './access.js';
import { PutSettingRequestSchema } from './settings.js';

const id = '01930000-0000-7000-8000-000000000001';
const messages = (result: { error?: { issues: { message: string }[] } }) => result.error?.issues.map((i) => i.message);

describe('role contracts', () => {
  it('take known permissions, each once', () => {
    expect(
      CreateRoleRequestSchema.safeParse({
        code: 'night_shift',
        nameEn: 'Night',
        nameAm: 'ሌሊት',
        permissions: ['pos.sell'],
      }).success,
    ).toBe(true);
    expect(
      CreateRoleRequestSchema.safeParse({ code: 'Night', nameEn: 'N', nameAm: 'N', permissions: [] }).success,
    ).toBe(false);
    expect(messages(UpdateRoleRequestSchema.safeParse({ permissions: ['pos.sell', 'pos.sell'] }))).toEqual([
      'List each permission once',
    ]);
    expect(UpdateRoleRequestSchema.safeParse({ permissions: ['pos.steal'] }).success).toBe(false);
    expect(messages(UpdateRoleRequestSchema.safeParse({}))).toEqual(['Change at least one field']);
  });
});

describe('user contracts', () => {
  const user = { username: 'Sara', fullName: 'Sara Bekele', roleIds: [id], branchIds: [id] };

  it('default the qualification and language, and need a licence for a pharmacist or druggist', () => {
    expect(CreateUserRequestSchema.parse(user)).toMatchObject({
      username: 'sara',
      qualification: 'none',
      language: 'am',
    });
    expect(messages(CreateUserRequestSchema.safeParse({ ...user, qualification: 'pharmacist' }))).toEqual([
      'A pharmacist or druggist needs a professional licence number',
    ]);
    expect(
      CreateUserRequestSchema.safeParse({ ...user, qualification: 'druggist', professionalLicenceNo: 'DR-1' }).success,
    ).toBe(true);
  });

  it('need at least one branch, and each role and branch once', () => {
    expect(messages(CreateUserRequestSchema.safeParse({ ...user, branchIds: [] }))).toEqual([
      'A user works in at least one branch',
    ]);
    expect(messages(CreateUserRequestSchema.safeParse({ ...user, roleIds: [id, id] }))).toEqual(['List each one once']);
    expect(messages(UpdateUserRequestSchema.safeParse({ branchIds: [] }))).toEqual([
      'A user works in at least one branch',
    ]);
    expect(messages(UpdateUserRequestSchema.safeParse({}))).toEqual(['Change at least one field']);
    expect(UpdateUserRequestSchema.safeParse({ isActive: false }).success).toBe(true);
  });
});

describe('approval contract', () => {
  it('takes the PIN or the password of the approver, never both or neither, with a reason', () => {
    const approval = { username: 'manager', reason: 'Damaged box' };
    expect(ApprovalInputSchema.safeParse({ ...approval, pin: '1234' }).success).toBe(true);
    expect(ApprovalInputSchema.safeParse({ ...approval, password: 'secret' }).success).toBe(true);
    expect(messages(ApprovalInputSchema.safeParse({ ...approval, pin: '1234', password: 'secret' }))).toEqual([
      'Give the PIN or the password, not both',
    ]);
    expect(ApprovalInputSchema.safeParse(approval).success).toBe(false);
    expect(ApprovalInputSchema.safeParse({ ...approval, pin: '1234', reason: 'ok' }).success).toBe(false);
  });
});

describe('setting contract', () => {
  it('accepts null as a value but not a missing one', () => {
    expect(PutSettingRequestSchema.safeParse({ scope: 'branch', value: null }).success).toBe(true);
    expect(messages(PutSettingRequestSchema.safeParse({ scope: 'branch' }))).toEqual([
      'Give a value (null is a value)',
    ]);
  });
});
