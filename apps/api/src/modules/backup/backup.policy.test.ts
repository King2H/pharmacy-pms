import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETENTION,
  RETRY_AFTER_FAILURE_MS,
  backupFileName,
  backupFileTime,
  filesToDelete,
  isBackupDue,
  isRestoreTestDue,
  lastScheduledMoment,
  migrationGate,
  PRE_UPGRADE_MAX_AGE_MS,
  parseBackupTime,
  parseRetention,
} from './backup.policy.js';

const ZONE = 'Africa/Addis_Ababa'; // UTC+3, no daylight saving
const at = (iso: string) => new Date(iso);

describe('backup file names', () => {
  it('says when and why, and reads back', () => {
    const name = backupFileName(at('2026-12-22T22:30:05.123Z'), 'scheduled');
    expect(name).toBe('pms-20261222T223005Z-scheduled.dump.gpg');
    expect(backupFileTime(name)).toEqual(at('2026-12-22T22:30:05Z'));
    expect(backupFileName(at('2026-01-02T03:04:05Z'), 'pre_upgrade')).toBe('pms-20260102T030405Z-pre_upgrade.dump.gpg');
  });

  it('does not take other files for backups', () => {
    for (const name of [
      'pms-20261222T223005Z-scheduled.dump.gpg.partial',
      'notes.txt',
      'pms-20261322T223005Z-manual.dump.gpg',
      'pms-20261222T223005Z-other.dump.gpg',
    ]) {
      expect(backupFileTime(name)).toBeNull();
    }
  });
});

describe('backup time', () => {
  it('parses HH:MM and refuses anything else', () => {
    expect(parseBackupTime('01:30')).toEqual({ hour: 1, minute: 30 });
    expect(parseBackupTime('23:59')).toEqual({ hour: 23, minute: 59 });
    for (const bad of ['1:30', '24:00', '12:60', '', 'noon']) expect(() => parseBackupTime(bad)).toThrow(/HH:MM/);
  });

  it('finds the last nightly moment in the pharmacy time zone', () => {
    const time = { hour: 1, minute: 30 }; // 01:30 Addis Ababa = 22:30 UTC the day before
    expect(lastScheduledMoment(at('2026-12-22T23:00:00Z'), time, ZONE)).toEqual(at('2026-12-22T22:30:00Z'));
    expect(lastScheduledMoment(at('2026-12-22T22:00:00Z'), time, ZONE)).toEqual(at('2026-12-21T22:30:00Z'));
    expect(lastScheduledMoment(at('2026-12-22T22:30:00Z'), time, ZONE)).toEqual(at('2026-12-22T22:30:00Z'));
    // Across a month and a year end.
    expect(lastScheduledMoment(at('2027-01-01T21:00:00Z'), time, ZONE)).toEqual(at('2026-12-31T22:30:00Z'));
  });
});

describe('when a backup is due', () => {
  const moment = at('2026-12-22T22:30:00Z');
  const none = { lastSucceededAt: null, lastFailedAt: null, lastRestoreTestAt: null };

  it('is due when none has ever succeeded', () => {
    expect(isBackupDue(at('2026-12-22T22:31:00Z'), moment, none)).toBe(true);
  });

  it('is not due again once one has succeeded since the nightly moment', () => {
    const done = { ...none, lastSucceededAt: at('2026-12-22T22:30:00Z') };
    expect(isBackupDue(at('2026-12-23T10:00:00Z'), moment, done)).toBe(false);
  });

  it('catches up when the server was off at the nightly moment', () => {
    const old = { ...none, lastSucceededAt: at('2026-12-20T22:30:00Z') };
    expect(isBackupDue(at('2026-12-23T07:00:00Z'), moment, old)).toBe(true);
  });

  it('waits after a failure before trying again', () => {
    const failed = { ...none, lastFailedAt: at('2026-12-22T22:31:00Z') };
    expect(isBackupDue(at('2026-12-22T22:40:00Z'), moment, failed)).toBe(false);
    expect(isBackupDue(new Date(at('2026-12-22T22:31:00Z').getTime() + RETRY_AFTER_FAILURE_MS), moment, failed)).toBe(
      true,
    );
  });

  it('restores a backup as a test once a week', () => {
    expect(isRestoreTestDue(at('2026-12-22T22:30:00Z'), none)).toBe(true);
    const recent = { ...none, lastRestoreTestAt: at('2026-12-17T22:30:00Z') };
    expect(isRestoreTestDue(at('2026-12-22T22:30:00Z'), recent)).toBe(false);
    expect(isRestoreTestDue(at('2026-12-24T22:30:00Z'), recent)).toBe(true);
  });
});

describe('rotation', () => {
  /** A nightly backup at 01:30 Addis Ababa for `days` days ending on the given date. */
  function nightly(lastUtc: string, days: number): string[] {
    const last = at(lastUtc).getTime();
    return Array.from({ length: days }, (_, i) => backupFileName(new Date(last - i * 86_400_000), 'scheduled'));
  }

  it('keeps 14 daily, 8 weekly and 12 monthly copies of a year of nightly backups', () => {
    const files = nightly('2026-12-22T22:30:00Z', 400);
    const deleted = new Set(filesToDelete(files, DEFAULT_RETENTION, ZONE));
    const kept = files.filter((f) => !deleted.has(f));
    // The last 14 days are all kept.
    expect(files.slice(0, 14).every((f) => !deleted.has(f))).toBe(true);
    // 14 daily + weekly copies older than those + monthly copies older than those; never more than the sum.
    expect(kept.length).toBeLessThanOrEqual(14 + 8 + 12);
    expect(kept.length).toBeGreaterThanOrEqual(14 + 12 - 1);
    // The oldest kept copy is about a year old (12 months back), and nothing older than 13 months stays.
    const oldest = Math.min(...kept.map((f) => backupFileTime(f)!.getTime()));
    expect(at('2026-12-22T22:30:00Z').getTime() - oldest).toBeGreaterThan(300 * 86_400_000);
    expect(at('2026-12-22T22:30:00Z').getTime() - oldest).toBeLessThan(400 * 86_400_000);
  });

  it('keeps every backup of the recent days, counted in the pharmacy time zone', () => {
    const morning = backupFileName(at('2026-12-21T05:00:00Z'), 'manual'); // 08:00 local, 21 Dec
    const evening = backupFileName(at('2026-12-21T17:00:00Z'), 'pre_upgrade'); // 20:00 local, 21 Dec
    const night = backupFileName(at('2026-12-21T22:30:00Z'), 'scheduled'); // 01:30 local, 22 Dec
    const older = backupFileName(at('2026-12-20T05:00:00Z'), 'manual'); // 08:00 local, 20 Dec
    const retention = { daily: 2, weekly: 1, monthly: 1 };
    // 22 Dec and 21 Dec are the two recent days: all three are kept; 20 Dec is neither recent nor a week's newest.
    expect(filesToDelete([morning, night, evening, older], retention, ZONE)).toEqual([older]);
  });

  it("never lets a backup made by hand remove that night's", () => {
    const night = backupFileName(at('2026-12-21T22:30:00Z'), 'scheduled');
    const byHand = backupFileName(at('2026-12-22T07:00:00Z'), 'manual');
    expect(filesToDelete([night, byHand], DEFAULT_RETENTION, ZONE)).toEqual([]);
  });

  it('counts only periods that have a backup, so a server that was off keeps its older copies', () => {
    const files = [
      backupFileName(at('2026-12-22T22:30:00Z'), 'scheduled'),
      backupFileName(at('2026-06-01T22:30:00Z'), 'scheduled'),
      backupFileName(at('2026-03-01T22:30:00Z'), 'scheduled'),
    ];
    expect(filesToDelete(files, { daily: 3, weekly: 1, monthly: 1 }, ZONE)).toEqual([]);
  });

  it('always keeps the newest backup and never touches other files', () => {
    const files = ['pms-20261222T223005Z-manual.dump.gpg.partial', 'README.txt', ...nightly('2026-12-22T22:30:00Z', 3)];
    const deleted = filesToDelete(files, { daily: 1, weekly: 1, monthly: 1 }, ZONE);
    expect(deleted).toHaveLength(2);
    expect(deleted).not.toContain(files[2]);
    expect(deleted.some((f) => !f.endsWith('.dump.gpg'))).toBe(false);
    expect(filesToDelete([], DEFAULT_RETENTION, ZONE)).toEqual([]);
  });
});

describe('retention settings', () => {
  it('uses the defaults and accepts whole numbers', () => {
    expect(parseRetention({})).toEqual(DEFAULT_RETENTION);
    expect(parseRetention({ daily: '7', weekly: '', monthly: '24' })).toEqual({ daily: 7, weekly: 8, monthly: 24 });
  });

  it('refuses anything else', () => {
    for (const bad of ['0', '-1', '1.5', 'many', '1001']) {
      expect(() => parseRetention({ daily: bad })).toThrow(/BACKUP_KEEP_DAILY/);
    }
  });
});

describe('migration gate (#155)', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const gate = (over: Partial<Parameters<typeof migrationGate>[0]>) =>
    migrationGate({
      pending: ['0046_next'],
      holdsPharmacy: true,
      lastPreUpgradeAt: null,
      now,
      override: false,
      ...over,
    });

  it('always lets a restart through, and a database without a pharmacy (first install, restore)', () => {
    expect(gate({ pending: [] })).toEqual({ allowed: true, reason: 'nothing_pending' });
    expect(gate({ holdsPharmacy: false })).toEqual({ allowed: true, reason: 'no_pharmacy' });
  });

  it('migrates a pharmacy only after a pre-upgrade backup from the last hour', () => {
    expect(gate({ lastPreUpgradeAt: minutesAgo(59) })).toEqual({ allowed: true, reason: 'recent_backup' });
    expect(gate({ lastPreUpgradeAt: minutesAgo(60) })).toEqual({ allowed: true, reason: 'recent_backup' });
    expect(gate({ lastPreUpgradeAt: minutesAgo(61) })).toEqual({ allowed: false });
    expect(gate({ lastPreUpgradeAt: null })).toEqual({ allowed: false });
    expect(PRE_UPGRADE_MAX_AGE_MS).toBe(3_600_000);
  });

  it('does not count a backup dated in the future, and lets the owner override knowingly', () => {
    expect(gate({ lastPreUpgradeAt: new Date(now.getTime() + 60_000) })).toEqual({ allowed: false });
    expect(gate({ override: true })).toEqual({ allowed: true, reason: 'override' });
  });
});
