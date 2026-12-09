import { z } from 'zod';
import { SETTING_KEYS } from '../settings.js';

export const SettingKeySchema = z.enum(SETTING_KEYS as [string, ...string[]]);

const values = z.record(z.string(), z.unknown());

/** `GET /settings`: what applies at the signed-in branch, and where each value comes from. */
export const SettingsResponseSchema = z
  .object({
    effective: values.meta({
      description: "In force at the session's branch: branch value, else organization's, else default.",
    }),
    organization: values.meta({ description: "The organization's own values (keys without one are absent)." }),
    branch: values.meta({ description: "The session branch's own values (keys without one are absent)." }),
    definitions: z.array(
      z.object({
        key: z.string(),
        description: z.string(),
        default: z.unknown(),
        branchOverride: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'Settings' });

export const SettingParamsSchema = z.object({ key: SettingKeySchema });

/**
 * `PUT /settings/{key}`. `branch` means the session's branch: the branch is never taken from the request.
 * The value is checked against the key's schema.
 */
export const PutSettingRequestSchema = z.object({
  scope: z.enum(['organization', 'branch']),
  value: z.unknown().refine((value) => value !== undefined, 'Give a value (null is a value)'),
});

export const DeleteSettingQuerySchema = z.object({ scope: z.enum(['organization', 'branch']) });

export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;
export type PutSettingRequest = z.output<typeof PutSettingRequestSchema>;
