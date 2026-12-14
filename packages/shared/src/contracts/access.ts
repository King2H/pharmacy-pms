import { z } from 'zod';
import { AMOUNT_PATTERN, Money } from '../money.js';
import { PERMISSION_CODES } from '../permissions.js';
import { PIN_PATTERN, QualificationSchema, UsernameSchema } from './auth.js';

export const PermissionCodeSchema = z.enum(PERMISSION_CODES);

export const IdParamsSchema = z.object({ id: z.uuid() });

const name = z.string().trim().min(1).max(120);

// ── Permissions and roles ────────────────────────────────────────────────────

export const PermissionListResponseSchema = z
  .array(
    z.object({
      code: PermissionCodeSchema,
      group: z.string(),
      description: z.string(),
      qualifications: z.array(QualificationSchema).meta({ description: 'Also needed, whatever the roles say.' }),
    }),
  )
  .meta({ id: 'PermissionList' });

export const RoleSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    nameEn: z.string(),
    nameAm: z.string(),
    isActive: z.boolean(),
    permissions: z.array(PermissionCodeSchema),
    adjustmentLimit: z.string().nullable().meta({
      description: 'Value at cost of a stock adjustment the role may post without approval (ETB); null is no limit.',
    }),
    discountLimitPercent: z.string().nullable().meta({
      description:
        "Share of a line's price the role may take off at the counter without approval, in percent; null is no limit.",
    }),
  })
  .meta({ id: 'Role' });

export const RoleListResponseSchema = z.array(RoleSchema).meta({ id: 'RoleList' });

const permissionList = z
  .array(PermissionCodeSchema)
  .refine((codes) => new Set(codes).size === codes.length, 'List each permission once');

/** An amount of birr, 0 or more, up to 2 decimal places; null is no limit. */
const limit = z
  .string()
  .trim()
  .regex(AMOUNT_PATTERN, 'An amount such as 1000 or 1000.50')
  .refine((value) => !value.startsWith('-'), 'Not below zero')
  .nullable();

const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/** A percentage from 0 to 100, up to 2 decimal places; null is no limit. */
const percentLimit = z
  .string()
  .trim()
  .regex(PERCENT_PATTERN, 'A percentage such as 5 or 12.5')
  .refine((value) => !PERCENT_PATTERN.test(value) || !Money.of(value).greaterThan(Money.of('100')), 'At most 100')
  .nullable();

export const CreateRoleRequestSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, 'Lower-case letters, digits and _, starting with a letter'),
  nameEn: name,
  nameAm: name,
  permissions: permissionList,
  adjustmentLimit: limit.default('0').meta({
    description: 'Value at cost of a stock adjustment the role may post without approval; null is no limit.',
  }),
  discountLimitPercent: percentLimit.default('0').meta({
    description:
      "Share of a line's price the role may take off at the counter without approval, in percent; null is no limit.",
  }),
});

export const UpdateRoleRequestSchema = z
  .object({
    nameEn: name,
    nameAm: name,
    isActive: z.boolean(),
    permissions: permissionList,
    adjustmentLimit: limit,
    discountLimitPercent: percentLimit,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

// ── Users ────────────────────────────────────────────────────────────────────

export const UserSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    fullName: z.string(),
    qualification: QualificationSchema,
    professionalLicenceNo: z.string().nullable(),
    language: z.enum(['am', 'en']),
    isActive: z.boolean(),
    hasPin: z.boolean(),
    mustChangePassword: z.boolean(),
    lockedUntil: z.iso.datetime().nullable().meta({ description: 'Set while locked out after wrong attempts.' }),
    roleIds: z.array(z.uuid()),
    branchIds: z.array(z.uuid()),
  })
  .meta({ id: 'User' });

/** `GET /users`: everyone, or those matching a search. */
export const UserQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .meta({ description: 'Words, each found in part of the username or full name.' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .meta({ description: 'At most this many (a picker, #96). Without it, every match.' }),
});

export const UserListResponseSchema = z.array(UserSchema).meta({ id: 'UserList' });

const uuidList = z.array(z.uuid()).refine((ids) => new Set(ids).size === ids.length, 'List each one once');

const licenceRule = {
  path: ['professionalLicenceNo'],
  message: 'A pharmacist or druggist needs a professional licence number',
};

export const CreateUserRequestSchema = z
  .object({
    username: UsernameSchema,
    fullName: name,
    qualification: QualificationSchema.default('none'),
    professionalLicenceNo: z.string().trim().min(1).max(60).nullable().optional(),
    language: z.enum(['am', 'en']).default('am'),
    roleIds: uuidList,
    branchIds: uuidList.refine((ids) => ids.length > 0, 'A user works in at least one branch'),
  })
  .refine((u) => u.qualification === 'none' || Boolean(u.professionalLicenceNo), licenceRule);

export const UpdateUserRequestSchema = z
  .object({
    fullName: name,
    qualification: QualificationSchema,
    professionalLicenceNo: z.string().trim().min(1).max(60).nullable(),
    language: z.enum(['am', 'en']),
    isActive: z.boolean(),
    roleIds: uuidList,
    branchIds: uuidList.refine((ids) => ids.length > 0, 'A user works in at least one branch'),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one field');

/** A new user, or a reset password: the one-time password is shown once, to hand over in person. */
export const TemporaryPasswordResponseSchema = z
  .object({
    user: UserSchema,
    temporaryPassword: z.string().meta({ description: 'Shown once; must be changed at the next sign-in.' }),
  })
  .meta({ id: 'TemporaryPasswordResponse' });

// ── Approvals ────────────────────────────────────────────────────────────────

/**
 * A second user's approval, sent with a request that needs it (a discount above the limit, an adjustment): the
 * approver's username and PIN or password, typed by the approver at the same terminal, and a reason. Never the
 * requester's own.
 */
export const ApprovalInputSchema = z
  .object({
    username: UsernameSchema,
    pin: z.string().regex(PIN_PATTERN, 'A PIN is 4 to 8 digits').optional(),
    password: z.string().min(1).max(128).optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .refine((a) => (a.pin === undefined) !== (a.password === undefined), {
    path: ['pin'],
    message: 'Give the PIN or the password, not both',
  });

export type PermissionList = z.infer<typeof PermissionListResponseSchema>;
export type Role = z.infer<typeof RoleSchema>;
export type CreateRoleRequest = z.output<typeof CreateRoleRequestSchema>;
export type UpdateRoleRequest = z.output<typeof UpdateRoleRequestSchema>;
export type User = z.infer<typeof UserSchema>;
export type UserQuery = z.output<typeof UserQuerySchema>;
export type CreateUserRequest = z.output<typeof CreateUserRequestSchema>;
export type UpdateUserRequest = z.output<typeof UpdateUserRequestSchema>;
export type TemporaryPasswordResponse = z.infer<typeof TemporaryPasswordResponseSchema>;
export type ApprovalInput = z.output<typeof ApprovalInputSchema>;
