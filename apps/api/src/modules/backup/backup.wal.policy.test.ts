import { describe, expect, it } from 'vitest';
import {
  BASE_BACKUP_EVERY_MS,
  DEFAULT_KEEP_BASE,
  RETRY_AFTER_FAILURE_MS,
  baseBackupFileName,
  baseBackupsToDelete,
  isBaseBackupDue,
  parseBaseBackupFileName,
  parseKeepBase,
  parseRecoveryTarget,
  postgresTimestamp,
  timelineOfSegment,
  walToRestore,
  chooseBaseBackup,
  startWalOfLabel,
  walToDelete,
} from './backup.policy.js';

// Base backups and the WAL archive (#188, CA-11): the rules, without a database or a disk.

const at = (iso: string) => new Date(iso);
const CLUSTER = '7724424715531329579';
const OLD_CLUSTER = '7000000000000000001';
const seg = (n: number, timeline = 1) =>
  `${timeline.toString(16).toUpperCase().padStart(8, '0')}00000000${n.toString(16).toUpperCase().padStart(8, '0')}`;
const base = (iso: string, start: string, cluster = CLUSTER) => baseBackupFileName(at(iso), cluster, start);

describe('base backup file names', () => {
  it('say when, which cluster and the first WAL segment needed, and read back', () => {
    const name = base('2026-12-28T18:35:55.400Z', seg(4));
    expect(name).toBe(`pms-20261228T183555Z-base-${CLUSTER}-000000010000000000000004.tar.gpg`);
    expect(parseBaseBackupFileName(name)).toEqual({
      name,
      startedAt: at('2026-12-28T18:35:55Z'),
      systemIdentifier: CLUSTER,
      startWal: seg(4),
    });
  });

  it('are not mistaken for other files, and refuse what is not a cluster or a segment', () => {
    for (const other of [
      'pms-20261228T183555Z-scheduled.dump.gpg',
      'pms-config-latest.tar.gpg',
      `pms-20261228T183555Z-base-${CLUSTER}-000000010000000000000004.tar.gpg.partial`,
      'pms-20261228T183555Z-base.tar.gpg.partial',
      'wal',
    ]) {
      expect(parseBaseBackupFileName(other)).toBeNull();
    }
    expect(() => baseBackupFileName(at('2026-12-28T18:35:55Z'), 'x', seg(4))).toThrow(/system identifier/);
    expect(() => baseBackupFileName(at('2026-12-28T18:35:55Z'), CLUSTER, '0/4000028')).toThrow(/WAL segment/);
  });

  it("take the first segment from the backup's label, and refuse a label without one", () => {
    const label = [
      'START WAL LOCATION: 0/4000028 (file 000000010000000000000004)',
      'CHECKPOINT LOCATION: 0/4000080',
      'BACKUP METHOD: streamed',
      'START TIMELINE: 1',
    ].join('\n');
    expect(startWalOfLabel(label)).toBe(seg(4));
    expect(() => startWalOfLabel('LABEL: pms base backup')).toThrow(/START WAL LOCATION/);
  });
});

describe('when a base backup is due', () => {
  const moment = at('2026-12-22T22:30:00Z');
  const none = { lastSucceededAt: null, lastFailedAt: null, lastSucceededTimeline: null };

  it('is due at once when this cluster has none: no point-in-time restore is possible until one is taken', () => {
    expect(isBaseBackupDue(at('2026-12-22T10:00:00Z'), at('2026-12-21T22:30:00Z'), none, 1)).toBe(true);
  });

  it('is due once a week, after the nightly moment', () => {
    const lastWeek = { ...none, lastSucceededAt: at('2026-12-15T22:35:00Z'), lastSucceededTimeline: 1 };
    expect(isBaseBackupDue(at('2026-12-22T22:40:00Z'), moment, lastWeek, 1)).toBe(true);
    // The night before, six days on, it is not yet due.
    expect(isBaseBackupDue(at('2026-12-21T22:40:00Z'), at('2026-12-21T22:30:00Z'), lastWeek, 1)).toBe(false);
    const tonight = { ...none, lastSucceededAt: at('2026-12-22T22:35:00Z'), lastSucceededTimeline: 1 };
    expect(isBaseBackupDue(at('2026-12-23T09:00:00Z'), moment, tonight, 1)).toBe(false);
    expect(BASE_BACKUP_EVERY_MS).toBe(7 * 24 * 60 * 60_000);
  });

  it('waits after a failure before trying again', () => {
    const failed = { ...none, lastFailedAt: at('2026-12-22T22:35:00Z') };
    expect(isBaseBackupDue(at('2026-12-22T22:40:00Z'), moment, failed, 1)).toBe(false);
    expect(
      isBaseBackupDue(new Date(at('2026-12-22T22:35:00Z').getTime() + RETRY_AFTER_FAILURE_MS), moment, failed, 1),
    ).toBe(true);
  });

  it('is due at once after a point-in-time restore: the new timeline needs a base backup of its own', () => {
    const tonight = { ...none, lastSucceededAt: at('2026-12-22T22:35:00Z'), lastSucceededTimeline: 1 };
    expect(isBaseBackupDue(at('2026-12-23T09:00:00Z'), moment, tonight, 2)).toBe(true);
    // A failure still waits, so a restore that keeps failing is not retried every minute.
    const failing = { ...tonight, lastFailedAt: at('2026-12-23T08:55:00Z') };
    expect(isBaseBackupDue(at('2026-12-23T09:00:00Z'), moment, failing, 2)).toBe(false);
  });
});

describe('pruning base backups', () => {
  it('keeps the newest ones and never touches other files', () => {
    const files = [
      base('2026-12-01T22:35:00Z', seg(2)),
      base('2026-12-08T22:35:00Z', seg(40)),
      base('2026-12-15T22:35:00Z', seg(90)),
      'pms-20261215T223000Z-scheduled.dump.gpg',
      'pms-config-latest.tar.gpg',
      'wal',
    ];
    expect(baseBackupsToDelete(files, 2)).toEqual([files[0]]);
    expect(baseBackupsToDelete(files, 1)).toEqual([files[1], files[0]]);
    expect(baseBackupsToDelete(files, 3)).toEqual([]);
  });
});

describe('pruning the WAL archive', () => {
  const folder = (names: string[]) => names.map((n) => `${n}.gpg`);

  it("keeps every segment from the oldest kept base backup's first one, and the timeline history", () => {
    const folders = new Map([
      [
        CLUSTER,
        folder([seg(3), seg(4), `${seg(4)}.00000028.backup`, seg(5), seg(9), '00000002.history', seg(1, 2)]).concat(
          `${seg(2)}.gpg.partial`,
        ),
      ],
    ]);
    const kept = [base('2026-12-08T22:35:00Z', seg(4)), base('2026-12-15T22:35:00Z', seg(9))];
    expect(walToDelete(folders, kept, CLUSTER)).toEqual({
      files: [
        { folder: CLUSTER, name: `${seg(3)}.gpg` },
        { folder: CLUSTER, name: `${seg(2)}.gpg.partial` },
      ],
      folders: [],
    });
  });

  it('after a point-in-time restore, keeps the new timeline and drops the old one once a base backup is on the new one', () => {
    const folders = new Map([[CLUSTER, folder([seg(8), seg(9), '00000002.history', seg(9, 2), seg(10, 2)])]]);
    const onNewTimeline = [base('2026-12-20T22:35:00Z', seg(10, 2))];
    expect(walToDelete(folders, onNewTimeline, CLUSTER).files.map((f) => f.name)).toEqual(
      folder([seg(8), seg(9), seg(9, 2)]),
    );
  });

  it("removes another cluster's folder once no kept base backup belongs to it", () => {
    const folders = new Map([
      [OLD_CLUSTER, folder([seg(50), seg(51)])],
      [CLUSTER, folder([seg(1), seg(2)])],
    ]);
    expect(walToDelete(folders, [base('2026-12-20T22:35:00Z', seg(2))], CLUSTER)).toEqual({
      files: [{ folder: CLUSTER, name: `${seg(1)}.gpg` }],
      folders: [OLD_CLUSTER],
    });
    // While an old cluster's base backup is still kept, its WAL stays with it.
    const both = [base('2026-12-13T22:35:00Z', seg(50), OLD_CLUSTER), base('2026-12-20T22:35:00Z', seg(2))];
    expect(walToDelete(folders, both, CLUSTER).folders).toEqual([]);
  });

  it("never deletes the current cluster's WAL before its first base backup, nor folders it does not know", () => {
    const folders = new Map([
      [CLUSTER, folder([seg(1), seg(2)])],
      ['lost+found', ['x']],
    ]);
    expect(walToDelete(folders, [], CLUSTER)).toEqual({ files: [], folders: [] });
  });
});

describe('BACKUP_KEEP_BASE', () => {
  it('defaults to two, and takes a whole number from 1 to 100', () => {
    expect(parseKeepBase(undefined)).toBe(DEFAULT_KEEP_BASE);
    expect(parseKeepBase('')).toBe(2);
    expect(parseKeepBase('4')).toBe(4);
    for (const bad of ['0', '101', '1.5', 'two']) expect(() => parseKeepBase(bad)).toThrow(/BACKUP_KEEP_BASE/);
  });
});

describe('the moment to restore to', () => {
  const now = at('2026-12-28T12:00:00Z');

  it('takes latest, or a date and time with its zone, in the forms people type', () => {
    expect(parseRecoveryTarget('latest', now)).toBe('latest');
    expect(parseRecoveryTarget('2026-12-28T10:15:00+03:00', now)).toEqual(at('2026-12-28T07:15:00Z'));
    expect(parseRecoveryTarget('2026-12-28 10:15+03', now)).toEqual(at('2026-12-28T07:15:00Z'));
    expect(parseRecoveryTarget('2026-12-28 10:15:30.25+0300', now)).toEqual(at('2026-12-28T07:15:30.250Z'));
    expect(parseRecoveryTarget('2026-12-28T07:15:00Z', now)).toEqual(at('2026-12-28T07:15:00Z'));
  });

  it('refuses a time without a zone, nonsense and the future', () => {
    expect(() => parseRecoveryTarget('2026-12-28 10:15:00', now)).toThrow(/with its zone/);
    expect(() => parseRecoveryTarget('yesterday', now)).toThrow(/not a time to restore to/);
    expect(() => parseRecoveryTarget('2026-13-45 10:15+03', now)).toThrow(/not a valid date/);
    expect(() => parseRecoveryTarget('2026-12-28 16:00+03', now)).toThrow(/in the future/);
  });

  it("is written out for PostgreSQL with its offset, which refuses ISO 8601's Z there", () => {
    expect(postgresTimestamp(at('2026-12-28T07:15:30.250Z'))).toBe('2026-12-28 07:15:30.250+00');
  });
});

describe('the base backup and WAL a recovery uses', () => {
  const files = [
    base('2026-12-08T22:35:00Z', seg(40)),
    base('2026-12-15T22:35:00Z', seg(90), OLD_CLUSTER),
    base('2026-12-22T22:35:00Z', seg(140)),
    'pms-20261222T223000Z-scheduled.dump.gpg',
    'wal',
  ];

  it('starts from the newest base backup before the moment, of whichever cluster', () => {
    expect(chooseBaseBackup(files, at('2026-12-20T09:00:00Z'))?.name).toBe(files[1]);
    expect(chooseBaseBackup(files, at('2026-12-22T22:35:00Z'))?.name).toBe(files[1]);
    expect(chooseBaseBackup(files, at('2026-12-23T09:00:00Z'))?.name).toBe(files[2]);
    expect(chooseBaseBackup(files, 'latest')?.name).toBe(files[2]);
    expect(chooseBaseBackup(files, at('2026-12-01T09:00:00Z'))).toBeNull();
  });

  it('decrypts the segments from the first one it needs, on every timeline, and every history file', () => {
    const archived = [
      `${seg(139)}.gpg`,
      `${seg(139)}.gpg.sha256`,
      `${seg(140)}.gpg`,
      `${seg(140)}.00000028.backup.gpg`,
      `${seg(141)}.gpg`,
      `${seg(142)}.gpg.partial`,
      '00000002.history.gpg',
      '00000002.history.gpg.sha256',
      `${seg(141, 2)}.gpg`,
    ];
    expect(walToRestore(archived, seg(140))).toEqual([seg(140), seg(141), '00000002.history', seg(141, 2)]);
  });

  it('reads the timeline from a segment name', () => {
    expect(timelineOfSegment(seg(140))).toBe(1);
    expect(timelineOfSegment(seg(3, 0x1a))).toBe(26);
    expect(() => timelineOfSegment('wal')).toThrow(/not a WAL file name/);
  });
});
