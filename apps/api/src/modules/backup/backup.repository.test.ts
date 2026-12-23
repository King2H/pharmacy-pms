import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../db/database.js';
import { resolveTestDatabaseUrls } from '../../tests/testDatabase.js';
import * as repo from './backup.repository.js';

// backup_run is written by the backup service as the database owner, and only read by the API (#151).
const urls = resolveTestDatabaseUrls(process.env);
const owner = createDatabase(urls.ownerUrl, { max: 1 });
const app = createDatabase(urls.appUrl, { max: 1 });
afterAll(async () => {
  await owner.close();
  await app.close();
});

// Runs are never deleted, so each test starts from an empty table by truncating it (TRUNCATE fires no row trigger).
beforeEach(async () => {
  await sql`TRUNCATE backup_run`.execute(owner.db);
});

const success = {
  fileName: 'pms-20261222T223000Z-scheduled.dump.gpg',
  sizeBytes: 1234,
  sha256: 'a'.repeat(64),
  verification: 'readable' as const,
  checks: null,
};

describe('backup runs', () => {
  it('records a run from start to success, and the history says so', async () => {
    const id = await repo.insertRun(owner.db, 'scheduled', new Date('2026-12-22T22:30:00Z'));
    await repo.markSucceeded(owner.db, id, success);
    const [run] = await repo.recentRuns(owner.db, 5);
    expect(run).toMatchObject({
      status: 'succeeded',
      file_name: success.fileName,
      size_bytes: '1234',
      verification: 'readable',
    });
    expect(run!.finished_at).not.toBeNull();
    expect(await repo.history(owner.db)).toEqual({
      lastSucceededAt: new Date('2026-12-22T22:30:00Z'),
      lastFailedAt: null,
      lastRestoreTestAt: null,
    });
  });

  it('remembers a failure until a later backup succeeds, and the last restore test', async () => {
    const restored = await repo.insertRun(owner.db, 'scheduled', new Date('2026-12-15T22:30:00Z'));
    await repo.markSucceeded(owner.db, restored, {
      ...success,
      fileName: 'pms-20261215T223000Z-scheduled.dump.gpg',
      verification: 'restored',
      checks: { ok: true, auditChain: 'intact', ledger: 'sound' },
    });
    const failed = await repo.insertRun(owner.db, 'scheduled', new Date('2026-12-22T22:30:00Z'));
    await repo.markFailed(owner.db, failed, 'gpg failed (exit 2): no public key', null);

    const past = await repo.history(owner.db);
    expect(past.lastFailedAt).not.toBeNull();
    expect(past.lastRestoreTestAt).toEqual(new Date('2026-12-15T22:30:00Z'));

    const later = await repo.insertRun(owner.db, 'manual', new Date(Date.now() + 60_000));
    await repo.markSucceeded(owner.db, later, { ...success, fileName: 'pms-20261223T080000Z-manual.dump.gpg' });
    expect((await repo.history(owner.db)).lastFailedAt).toBeNull();
  });

  it('records a run a stopped service left running as failed', async () => {
    await repo.insertRun(owner.db, 'manual', new Date());
    expect(await repo.failAbandonedRuns(owner.db)).toBe(1);
    const [run] = await repo.recentRuns(owner.db, 1);
    expect(run).toMatchObject({ status: 'failed', error: 'The backup service stopped before the backup finished.' });
  });

  it('refuses a success without its file, hash and verification, and a failure without a reason', async () => {
    const id = await repo.insertRun(owner.db, 'manual', new Date());
    await expect(
      owner.db
        .updateTable('backup_run')
        .set({ status: 'succeeded', finished_at: new Date() })
        .where('id', '=', id)
        .execute(),
    ).rejects.toThrow(/backup_run_succeeded/);
    await expect(
      owner.db
        .updateTable('backup_run')
        .set({ status: 'failed', finished_at: new Date() })
        .where('id', '=', id)
        .execute(),
    ).rejects.toThrow(/backup_run_failed/);
    await expect(repo.markSucceeded(owner.db, id, { ...success, fileName: '../../etc/passwd' })).rejects.toThrow(
      /backup_run_file_name_check/,
    );
  });

  it('never deletes a run', async () => {
    const id = await repo.insertRun(owner.db, 'manual', new Date());
    await expect(owner.db.deleteFrom('backup_run').where('id', '=', id).execute()).rejects.toThrow(/never deleted/);
  });

  it('lets the API read the runs but not write them', async () => {
    const id = await repo.insertRun(owner.db, 'manual', new Date());
    expect(await repo.recentRuns(app.db, 5)).toHaveLength(1);
    await expect(repo.insertRun(app.db, 'manual', new Date())).rejects.toThrow(/permission denied/);
    await expect(repo.markFailed(app.db, id, 'forged', null)).rejects.toThrow(/permission denied/);
  });
});
