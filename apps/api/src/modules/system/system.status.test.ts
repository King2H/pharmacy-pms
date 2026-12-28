import { SystemStatusResponseSchema } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import {
  insertBaseRun,
  insertRun,
  markBaseFailed,
  markBaseSucceeded,
  markFailed,
  markSucceeded,
  reportServiceStatus,
  systemIdentifier,
} from '../backup/backup.repository.js';
import { setupInstallation } from '../organization/organization.service.js';
import { jobRecorder } from './system.service.js';

/** The system status page and its banner (#155, revised review CA-02), read through the API. */

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const app = createApp({ db, auth: { idleTimeoutMinutes: 480, absoluteTimeoutHours: 12, cookieSecure: true } });
let admin: Signed;
let cashier: Signed;
const GB = 1024 ** 3;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

beforeEach(async () => {
  await resetBusinessData(owner);
  // Written by the backup service and the job runner; backup runs are never deleted, so truncate.
  await sql`TRUNCATE backup_run, base_backup_run, backup_service_status, daily_job_status`.execute(owner.db);
  const { branch } = await setupInstallation(db, setupRequest());
  await addStaff(db, 'admin', { branchIds: [branch.id], roles: ['administrator'] });
  await addStaff(db, 'cashier', { branchIds: [branch.id], roles: ['cashier'] });
  admin = await signIn(app, 'admin');
  cashier = await signIn(app, 'cashier');
});

/** A backup that succeeded `hours` ago, as the backup service records one. */
async function backupAt(hours: number, sizeBytes = GB): Promise<void> {
  const id = await insertRun(owner.db, 'scheduled', hoursAgo(hours));
  await markSucceeded(owner.db, id, {
    fileName: `pms-${hoursAgo(hours).toISOString().replace(/[-:]/g, '').slice(0, 15)}Z-scheduled.dump.gpg`,
    sizeBytes,
    sha256: 'a'.repeat(64),
    verification: 'restored',
    checks: null,
  });
}

const heartbeat = (free = 400 * GB, total = 500 * GB) =>
  reportServiceStatus(owner.db, {
    checkedAt: new Date(),
    backupDisk: { freeBytes: free, totalBytes: total },
    databaseDisk: { freeBytes: 200 * GB, totalBytes: 250 * GB },
  });

async function status() {
  const res = await as(app, admin, 'get', '/system/status');
  expect(res.status).toBe(200);
  return SystemStatusResponseSchema.parse(res.body);
}
const banners = async () => (await status()).problems.filter((p) => p.banner).map((p) => p.code);

describe('GET /api/v1/system/status', () => {
  it('is for those who look after backups: a cashier is refused', async () => {
    expect((await as(app, cashier, 'get', '/system/status')).status).toBe(403);
  });

  it('shows no banner with a recent backup, a live backup service and healthy jobs', async () => {
    await backupAt(10);
    await heartbeat();
    await jobRecorder(db).started('low-stock', hoursAgo(1));
    await jobRecorder(db).ended('low-stock', hoursAgo(1), null);
    const body = await status();
    // The test database runs without WAL archiving: noted, without a banner (production has it on, #188).
    expect(body.problems.map((p) => p.code)).toEqual(['offsite_not_set_up', 'wal_archiving_off']);
    expect(body.level).toBe('info');
    expect(body.backups.recent).toHaveLength(1);
    expect(body.jobs).toEqual([expect.objectContaining({ name: 'low-stock', lastError: null })]);
    expect(body.service.backupDisk).toEqual({ freeBytes: 400 * GB, totalBytes: 500 * GB });
  });

  it('shows the banner once the last good backup is more than 26 hours old', async () => {
    await backupAt(27);
    await heartbeat();
    expect(await banners()).toEqual(['backup_stale']);
    expect((await status()).level).toBe('critical');
  });

  it('shows a failed backup, a stopped backup service, a failing job and a full backup disk', async () => {
    await backupAt(20);
    const failed = await insertRun(owner.db, 'scheduled', hoursAgo(1));
    await markFailed(owner.db, failed, 'gpg: no space left on device', null);
    // The service last reported 20 minutes ago, and then saw 3 % free.
    await reportServiceStatus(owner.db, {
      checkedAt: new Date(Date.now() - 20 * 60_000),
      backupDisk: { freeBytes: 3 * GB, totalBytes: 100 * GB },
      databaseDisk: null,
    });
    const jobs = jobRecorder(db);
    await jobs.started('expiry-quarantine', hoursAgo(1));
    await jobs.ended('expiry-quarantine', hoursAgo(1), 'connection refused');

    const body = await status();
    expect(body.problems.filter((p) => p.banner).map((p) => [p.code, p.level])).toEqual([
      ['backup_service_down', 'critical'],
      ['backup_disk_low', 'critical'],
      ['backup_failed', 'warning'],
      ['job_failed', 'warning'],
    ]);
    expect(body.problems.find((p) => p.code === 'job_failed')?.subject).toBe('expiry-quarantine');
    expect(body.jobs[0]).toMatchObject({ name: 'expiry-quarantine', lastError: 'connection refused' });
    expect(body.backups.recent[0]).toMatchObject({ status: 'failed', error: 'gpg: no space left on device' });
  });

  it('shows WAL archiving as PostgreSQL reports it, the timeline and the base backups (#188)', async () => {
    const cluster = await systemIdentifier(owner.db);
    const failed = await insertBaseRun(owner.db, hoursAgo(30), cluster);
    await markBaseFailed(owner.db, failed, 'WAL archiving is failing');
    const lastWeekly = hoursAgo(2);
    const good = await insertBaseRun(owner.db, lastWeekly, cluster);
    await markBaseSucceeded(owner.db, good, {
      fileName: `pms-20261228T090000Z-base-${cluster}-000000010000000000000004.tar.gpg`,
      startWal: '000000010000000000000004',
      sizeBytes: 5 * GB,
      sha256: 'b'.repeat(64),
    });

    const body = await status();
    expect(body.archiving).toMatchObject({ enabled: false, failing: false });
    expect(body.baseBackups.timeline).toBe(1);
    expect(body.baseBackups.lastSucceededAt).toBe(lastWeekly.toISOString());
    expect(body.baseBackups.recent.map((run) => [run.status, run.sizeBytes, run.error])).toEqual([
      ['succeeded', 5 * GB, null],
      ['failed', null, 'WAL archiving is failing'],
    ]);
  });

  it('says so when nothing has been backed up and the backup service has never reported', async () => {
    expect(await banners()).toEqual(['backup_missing', 'backup_service_down']);
  });
});

describe('the API database user', () => {
  it('cannot write what the backup service reports', async () => {
    await expect(heartbeatAsApp()).rejects.toThrow(/permission denied/);
  });
});

function heartbeatAsApp() {
  return reportServiceStatus(db, {
    checkedAt: new Date(),
    backupDisk: { freeBytes: 1, totalBytes: 2 },
    databaseDisk: null,
  });
}
