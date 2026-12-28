import { z } from 'zod';

export const HealthResponseSchema = z.object({ status: z.literal('ok') }).meta({ id: 'HealthResponse' });

export const EthiopianDateSchema = z.object({
  year: z.int(),
  month: z.int().min(1).max(13),
  day: z.int().min(1).max(30),
});

/**
 * `GET /api/v1/system/clock`: the server's clock, the one every counter shares. Business dates, expiry
 * checks and document dates come from it, never from the counter PC's own clock.
 */
export const ClockResponseSchema = z
  .object({
    serverTime: z.iso.datetime().meta({ description: 'Now, from the database server, in UTC.' }),
    timeZone: z.string().meta({ description: 'The time zone business dates are counted in.' }),
    businessDate: z.iso.date().meta({ description: 'Today in that time zone (Gregorian).' }),
    ethiopianDate: EthiopianDateSchema.meta({ description: 'The same day in the Ethiopian calendar.' }),
  })
  .meta({ id: 'ClockResponse' });

/**
 * System status (#155, revised review CA-02): what keeps the pharmacy's data safe, and what needs someone's action.
 * A problem with `banner` set is also shown as a banner across the application to those who may see this status.
 */
export const SYSTEM_PROBLEMS = [
  'backup_missing',
  'backup_stale',
  'backup_failed',
  'restore_test_stale',
  'backup_service_down',
  'offsite_not_set_up',
  'job_failed',
  'job_stale',
  'backup_disk_low',
  'database_disk_low',
  // Point-in-time restore (#188 part 3).
  'wal_archiving_failed',
  'wal_archiving_stale',
  'wal_archiving_off',
  'base_backup_missing',
  'base_backup_overdue',
] as const;
export type SystemProblemCode = (typeof SYSTEM_PROBLEMS)[number];
export const SYSTEM_LEVELS = ['info', 'warning', 'critical'] as const;
export type SystemLevel = (typeof SYSTEM_LEVELS)[number];

const DiskSchema = z.object({ freeBytes: z.number(), totalBytes: z.number() });

export const SystemProblemSchema = z.object({
  code: z.enum(SYSTEM_PROBLEMS),
  level: z.enum(SYSTEM_LEVELS),
  banner: z.boolean().meta({ description: 'Shown as a banner across the application, not only on this page.' }),
  since: z.iso.datetime().nullable().meta({ description: 'The moment it refers to: the last backup, the failure…' }),
  subject: z.string().nullable().meta({ description: 'The job it is about, for job problems.' }),
});

export const SystemStatusResponseSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    level: z.enum(['ok', ...SYSTEM_LEVELS]).meta({ description: 'The worst problem’s level; ok without any.' }),
    problems: z.array(SystemProblemSchema).meta({ description: 'Worst first.' }),
    backups: z.object({
      lastSucceededAt: z.iso.datetime().nullable(),
      lastFailedAt: z.iso.datetime().nullable().meta({ description: 'Only a failure since the last success.' }),
      lastRestoreTestAt: z.iso.datetime().nullable(),
      recent: z.array(
        z.object({
          kind: z.enum(['scheduled', 'manual', 'pre_upgrade']),
          startedAt: z.iso.datetime(),
          status: z.enum(['running', 'succeeded', 'failed']),
          fileName: z.string().nullable(),
          sizeBytes: z.number().nullable(),
          verification: z.enum(['readable', 'restored']).nullable(),
          error: z.string().nullable(),
        }),
      ),
    }),
    archiving: z
      .object({
        enabled: z.boolean().meta({ description: 'PostgreSQL’s archive_mode is on.' }),
        failing: z.boolean().meta({ description: 'The last attempt failed, and none has succeeded since.' }),
        lastArchivedWal: z.string().nullable(),
        lastArchivedAt: z.iso.datetime().nullable(),
        lastFailedWal: z.string().nullable(),
        lastFailedAt: z.iso.datetime().nullable(),
      })
      .meta({ description: 'Continuous WAL archiving, for a restore to a moment (#188).' }),
    baseBackups: z.object({
      lastSucceededAt: z.iso.datetime().nullable().meta({ description: 'Of this database and its current timeline.' }),
      timeline: z
        .number()
        .int()
        .meta({ description: 'The timeline the database runs on: 1 until a restore to a moment.' }),
      recent: z.array(
        z.object({
          startedAt: z.iso.datetime(),
          status: z.enum(['running', 'succeeded', 'failed']),
          fileName: z.string().nullable(),
          sizeBytes: z.number().nullable(),
          error: z.string().nullable(),
        }),
      ),
    }),
    service: z.object({
      checkedAt: z.iso.datetime().nullable().meta({ description: 'The backup service’s last heartbeat.' }),
      backupDisk: DiskSchema.nullable(),
      databaseDisk: DiskSchema.nullable(),
    }),
    jobs: z.array(
      z.object({
        name: z.string(),
        lastStartedAt: z.iso.datetime(),
        lastSucceededAt: z.iso.datetime().nullable(),
        lastFailedAt: z.iso.datetime().nullable(),
        lastError: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'SystemStatusResponse' });

export type SystemProblem = z.infer<typeof SystemProblemSchema>;
export type SystemStatusResponse = z.infer<typeof SystemStatusResponseSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type ClockResponse = z.infer<typeof ClockResponseSchema>;

const reportText = z.string().max(2000).nullish();
const reportLine = z.number().nullish();

/**
 * `POST /api/v1/csp-reports` (#181): what a browser sends when the page breaks the Content Security Policy.
 * Older browsers send one `application/csp-report` object, newer ones a list (`application/reports+json`,
 * the Reporting API). Unknown fields are dropped; the API logs the violations and keeps nothing.
 */
export const CspReportRequestSchema = z
  .union([
    z.object({
      'csp-report': z.object({
        'document-uri': reportText,
        'violated-directive': reportText,
        'effective-directive': reportText,
        'blocked-uri': reportText,
        'source-file': reportText,
        'line-number': reportLine,
        disposition: reportText,
      }),
    }),
    z
      .array(
        z.object({
          type: z.string().max(100),
          body: z
            .object({
              documentURL: reportText,
              effectiveDirective: reportText,
              blockedURL: reportText,
              sourceFile: reportText,
              lineNumber: reportLine,
              disposition: reportText,
            })
            .nullish(),
        }),
      )
      .max(20),
  ])
  .meta({ id: 'CspReportRequest' });

export type CspReportRequest = z.infer<typeof CspReportRequestSchema>;
