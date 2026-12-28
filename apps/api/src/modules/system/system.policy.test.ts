import { describe, expect, it } from 'vitest';
import {
  clockReading,
  cspViolations,
  overallLevel,
  STATUS_LIMITS,
  systemProblems,
  type StatusReadings,
} from './system.policy.js';

describe('clockReading', () => {
  it('counts the business day in the time zone, with its Ethiopian date', () => {
    expect(clockReading(new Date('2026-12-06T21:30:00Z'), 'Africa/Addis_Ababa')).toEqual({
      serverTime: '2026-12-06T21:30:00.000Z',
      timeZone: 'Africa/Addis_Ababa',
      businessDate: '2026-12-07',
      ethiopianDate: { year: 2019, month: 3, day: 28 },
    });
  });
});

const now = new Date('2026-12-23T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const GB = 1024 ** 3;

/** Everything healthy: a backup last night, a restore test this week, the service just reported, plenty of room. */
function healthy(): StatusReadings {
  return {
    now,
    backups: { lastSucceededAt: hoursAgo(10), lastFailedAt: null, lastRestoreTestAt: hoursAgo(50), lastSizeBytes: GB },
    service: {
      checkedAt: new Date(now.getTime() - 60_000),
      backupDisk: { freeBytes: 400 * GB, totalBytes: 500 * GB },
      databaseDisk: { freeBytes: 200 * GB, totalBytes: 250 * GB },
    },
    archiving: {
      enabled: true,
      failing: false,
      lastArchivedAt: new Date(now.getTime() - 4 * 60_000),
      lastFailedAt: null,
      serverStartedAt: hoursAgo(200),
    },
    baseBackups: { lastSucceededAt: hoursAgo(3 * 24), lastSucceededTimeline: 1, currentTimeline: 1 },
    jobs: [{ name: 'low-stock', lastSucceededAt: hoursAgo(1), lastFailedAt: null }],
  };
}
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const codes = (readings: StatusReadings) => systemProblems(readings).map((p) => p.code);
const banners = (readings: StatusReadings) =>
  systemProblems(readings)
    .filter((p) => p.banner)
    .map((p) => p.code);

describe('systemProblems (#155)', () => {
  it('shows only the missing off-site copy, without a banner, when everything is healthy', () => {
    expect(systemProblems(healthy())).toEqual([
      { code: 'offsite_not_set_up', level: 'info', banner: false, since: null, subject: null },
    ]);
    expect(overallLevel(systemProblems(healthy()))).toBe('info');
  });

  it('raises a critical banner once the last good backup is more than 26 hours old, not before', () => {
    const at = (hours: number) => ({
      ...healthy(),
      backups: { ...healthy().backups, lastSucceededAt: hoursAgo(hours) },
    });
    expect(banners(at(25.9))).toEqual([]);
    expect(banners(at(26))).toEqual([]);
    expect(systemProblems(at(26.1))[0]).toEqual({
      code: 'backup_stale',
      level: 'critical',
      banner: true,
      since: hoursAgo(26.1).toISOString(),
      subject: null,
    });
    expect(STATUS_LIMITS.backupStaleMs).toBe(26 * 3_600_000);
  });

  it('raises a critical banner when no backup has ever succeeded, without asking for a restore test', () => {
    const none = {
      ...healthy(),
      backups: { lastSucceededAt: null, lastFailedAt: null, lastRestoreTestAt: null, lastSizeBytes: null },
    };
    expect(banners(none)).toEqual(['backup_missing']);
  });

  it('warns of a failure since the last success, and of a restore test older than eight days', () => {
    const r = healthy();
    r.backups.lastFailedAt = hoursAgo(1);
    r.backups.lastRestoreTestAt = hoursAgo(8 * 24 + 1);
    expect(banners(r)).toEqual(['backup_failed', 'restore_test_stale']);
  });

  it('raises a critical banner when the backup service has not reported for ten minutes, or ever', () => {
    const r = healthy();
    r.service.checkedAt = new Date(now.getTime() - 9 * 60_000);
    expect(codes(r)).not.toContain('backup_service_down');
    r.service.checkedAt = new Date(now.getTime() - 11 * 60_000);
    expect(banners(r)).toEqual(['backup_service_down']);
    expect(banners({ ...healthy(), service: { checkedAt: null, backupDisk: null, databaseDisk: null } })).toEqual([
      'backup_service_down',
    ]);
  });

  it('warns of a job that failed since it last succeeded, naming it, and of one that has not succeeded for 26 hours', () => {
    const r = healthy();
    r.jobs = [
      { name: 'expiry-quarantine', lastSucceededAt: hoursAgo(20), lastFailedAt: hoursAgo(1) },
      { name: 'low-stock', lastSucceededAt: hoursAgo(27), lastFailedAt: null },
      { name: 'recovered', lastSucceededAt: hoursAgo(1), lastFailedAt: hoursAgo(2) },
    ];
    const problems = systemProblems(r).filter((p) => p.code.startsWith('job_'));
    expect(problems.map((p) => [p.code, p.subject, p.banner])).toEqual([
      ['job_failed', 'expiry-quarantine', true],
      ['job_stale', 'low-stock', true],
    ]);
  });

  it('warns below 10 % free and is critical below 5 %, or when the backup disk cannot take the next backup', () => {
    const disk = (free: number, total = 100 * GB) => ({ freeBytes: free, totalBytes: total });
    const r = healthy();
    r.service.backupDisk = disk(9 * GB);
    r.service.databaseDisk = disk(4 * GB);
    expect(
      systemProblems(r)
        .filter((p) => p.code.endsWith('disk_low'))
        .map((p) => [p.code, p.level]),
    ).toEqual([
      ['database_disk_low', 'critical'],
      ['backup_disk_low', 'warning'],
    ]);
    r.service.databaseDisk = disk(50 * GB);
    r.service.backupDisk = disk(1.5 * GB, 2 * GB);
    expect(codes(r)).toContain('backup_disk_low');
    r.backups.lastSizeBytes = 2 * GB;
    expect(systemProblems(r).find((p) => p.code === 'backup_disk_low')?.level).toBe('critical');
  });

  it('lists the worst first', () => {
    const r = healthy();
    r.backups.lastFailedAt = hoursAgo(1);
    r.backups.lastSucceededAt = hoursAgo(30);
    expect(systemProblems(r).map((p) => p.level)).toEqual(['critical', 'warning', 'info']);
    expect(overallLevel(systemProblems(r))).toBe('critical');
    expect(overallLevel([])).toBe('ok');
  });
});

describe('systemProblems: archiving and base backups (#188)', () => {
  const archiving = (change: Partial<StatusReadings['archiving']>): StatusReadings => ({
    ...healthy(),
    archiving: { ...healthy().archiving, ...change },
  });
  const baseBackups = (change: Partial<StatusReadings['baseBackups']>): StatusReadings => ({
    ...healthy(),
    baseBackups: { ...healthy().baseBackups, ...change },
  });

  it('raises a critical banner when archiving fails, from the failure, even with a segment archived just before', () => {
    const failing = archiving({ failing: true, lastArchivedAt: minutesAgo(2), lastFailedAt: minutesAgo(1) });
    expect(systemProblems(failing)[0]).toEqual({
      code: 'wal_archiving_failed',
      level: 'critical',
      banner: true,
      since: minutesAgo(1).toISOString(),
      subject: null,
    });
    expect(banners(failing)).toEqual(['wal_archiving_failed']);
  });

  it('raises a critical banner when no segment has been archived for more than 15 minutes, not before', () => {
    expect(banners(archiving({ lastArchivedAt: minutesAgo(15) }))).toEqual([]);
    const stale = archiving({ lastArchivedAt: minutesAgo(16) });
    expect(banners(stale)).toEqual(['wal_archiving_stale']);
    expect(systemProblems(stale)[0]?.since).toBe(minutesAgo(16).toISOString());
    expect(STATUS_LIMITS.archivingStaleMs).toBe(15 * 60_000);
  });

  it('counts from the server start when it has archived nothing since (its statistics are lost in a crash)', () => {
    expect(banners(archiving({ lastArchivedAt: null, serverStartedAt: minutesAgo(5) }))).toEqual([]);
    const stuck = archiving({ lastArchivedAt: null, serverStartedAt: minutesAgo(20) });
    expect(banners(stuck)).toEqual(['wal_archiving_stale']);
    expect(systemProblems(stuck)[0]?.since).toBeNull();
  });

  it('warns when the base backup is more than 8 days old, the weekly one and a night late', () => {
    expect(banners(baseBackups({ lastSucceededAt: hoursAgo(8 * 24) }))).toEqual([]);
    const overdue = baseBackups({ lastSucceededAt: hoursAgo(8 * 24 + 1) });
    expect(systemProblems(overdue).map((p) => [p.code, p.level, p.banner])).toContainEqual([
      'base_backup_overdue',
      'warning',
      true,
    ]);
    expect(banners(overdue)).toEqual(['base_backup_overdue']);
  });

  it('warns when there is no base backup, or none of the timeline a restore to a moment started', () => {
    expect(banners(baseBackups({ lastSucceededAt: null, lastSucceededTimeline: null }))).toEqual([
      'base_backup_missing',
    ]);
    const restored = baseBackups({ lastSucceededAt: hoursAgo(1), lastSucceededTimeline: 1, currentTimeline: 2 });
    expect(banners(restored)).toEqual(['base_backup_missing']);
    expect(systemProblems(restored).find((p) => p.code === 'base_backup_missing')?.since).toBe(
      hoursAgo(1).toISOString(),
    );
  });

  it('only notes, without a banner, a database set up without archiving, such as a developer’s', () => {
    const off = {
      ...archiving({ enabled: false, lastArchivedAt: null, serverStartedAt: hoursAgo(100) }),
      baseBackups: { lastSucceededAt: null, lastSucceededTimeline: null, currentTimeline: 1 },
    };
    expect(codes(off)).toEqual(['offsite_not_set_up', 'wal_archiving_off']);
    expect(banners(off)).toEqual([]);
  });

  it('puts the archiving failure before the warnings', () => {
    const both = {
      ...archiving({ failing: true, lastFailedAt: minutesAgo(1) }),
      baseBackups: { lastSucceededAt: hoursAgo(10 * 24), lastSucceededTimeline: 1, currentTimeline: 1 },
    };
    expect(banners(both)).toEqual(['wal_archiving_failed', 'base_backup_overdue']);
  });
});

describe('cspViolations', () => {
  it('reads the older single-report format, without query strings', () => {
    expect(
      cspViolations({
        'csp-report': {
          'document-uri': 'https://pms.local/patients?search=Abebe#top',
          'violated-directive': 'style-src-elem',
          'effective-directive': 'style-src-elem',
          'blocked-uri': 'inline',
          'source-file': 'https://pms.local/assets/index.js?v=1',
          'line-number': 12,
          disposition: 'enforce',
        },
      }),
    ).toEqual([
      {
        document: 'https://pms.local/patients',
        directive: 'style-src-elem',
        blocked: 'inline',
        source: 'https://pms.local/assets/index.js',
        line: 12,
        disposition: 'enforce',
      },
    ]);
  });

  it('reads the Reporting API list and skips other report types', () => {
    expect(
      cspViolations([
        { type: 'deprecation', body: { documentURL: 'https://pms.local/' } },
        {
          type: 'csp-violation',
          body: {
            documentURL: 'https://pms.local/counter?q=amoxicillin',
            effectiveDirective: 'img-src',
            blockedURL: 'https://example.com/pixel.gif?id=7',
          },
        },
        { type: 'csp-violation', body: null },
      ]),
    ).toEqual([
      {
        document: 'https://pms.local/counter',
        directive: 'img-src',
        blocked: 'https://example.com/pixel.gif',
        source: null,
        line: null,
        disposition: null,
      },
    ]);
  });
});
