import { z } from 'zod';

const seq = z.string().regex(/^[1-9]\d{0,18}$/, 'An event number');

/** One audit event. `seq` is a string: it is a 64-bit number. Hashes are hex. */
export const AuditEventSchema = z
  .object({
    seq,
    occurredAt: z.iso.datetime(),
    userId: z.uuid().nullable().meta({ description: 'Who did it; null for the system or before sign-in.' }),
    userName: z.string().nullable().meta({ description: 'Their full name as it is now; null when there is no user.' }),
    branchId: z.uuid().nullable(),
    action: z.string(),
    entityType: z.string().nullable(),
    entityId: z.string().nullable(),
    data: z.record(z.string(), z.unknown()),
    ip: z.string().nullable(),
    prevHash: z.string(),
    hash: z.string(),
  })
  .meta({ id: 'AuditEvent' });

/** `GET /audit-events`: newest first, filtered; page with `before` = the `nextBefore` of the last page. */
export const AuditEventQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    userId: z.uuid().optional(),
    branchId: z.uuid().optional(),
    action: z
      .string()
      .regex(/^[a-z_]+(\.[a-z_]+)*$/)
      .optional()
      .meta({ description: 'An action, or a prefix of whole parts: `auth` matches `auth.login`.' }),
    entityType: z.string().max(40).optional(),
    entityId: z.string().max(100).optional(),
    patient: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^P[0-9]{6,}$/, 'A patient number')
      .optional()
      .meta({
        description: "A patient number: every event about that patient's record or prescriptions, read or changed.",
      }),
    before: seq.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to), {
    path: ['to'],
    message: '`to` is before `from`',
  });

export const AuditEventListResponseSchema = z
  .object({
    events: z.array(AuditEventSchema),
    nextBefore: seq.nullable().meta({ description: 'Pass as `before` for older events; null on the last page.' }),
  })
  .meta({ id: 'AuditEventList' });

export type AuditEvent = z.infer<typeof AuditEventSchema>;
export type AuditEventQuery = z.output<typeof AuditEventQuerySchema>;
export type AuditEventListResponse = z.infer<typeof AuditEventListResponseSchema>;
