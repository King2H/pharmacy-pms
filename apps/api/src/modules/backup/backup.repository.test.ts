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

describe('restore checks', () => {
  /** Runs `work` in a transaction that is always rolled back, so the shared test database is left as it was. */
  async function rolledBack(work: (tx: typeof owner.db) => Promise<void>): Promise<void> {
    const undo = new Error('rollback');
    await owner.db
      .transaction()
      .execute(async (tx) => {
        await work(tx);
        throw undo;
      })
      .catch((error: unknown) => {
        if (error !== undo) throw error;
      });
  }

  it('finds an attachment whose content no longer matches its stored fingerprint', async () => {
    await rolledBack(async (tx) => {
      const before = await repo.restoredRowCounts(tx);
      await sql`INSERT INTO attachment (owner_type, owner_id, file_name, media_type, byte_size, sha256, content)
                VALUES ('prescription', uuidv7(), 'intact.png', 'image/png', 3,
                        encode(sha256('\\x010203'::bytea), 'hex'), '\\x010203'::bytea),
                       ('prescription', uuidv7(), 'changed.png', 'image/png', 3,
                        encode(sha256('\\x010203'::bytea), 'hex'), '\\x010204'::bytea)`.execute(tx);
      const after = await repo.restoredRowCounts(tx);
      expect(after.attachments - before.attachments).toBe(2);
      expect(after.attachmentsChanged - before.attachmentsChanged).toBe(1);
    });
  });

  it('knows whether a database already holds a pharmacy', async () => {
    await rolledBack(async (tx) => {
      await sql`DELETE FROM organization`.execute(tx);
      expect(await repo.holdsPharmacy(tx)).toBe(false);
      await sql`INSERT INTO organization (name_en, name_am, licence_type) VALUES ('Test Pharmacy', 'ፋርማሲ', 'pharmacy')`.execute(
        tx,
      );
      expect(await repo.holdsPharmacy(tx)).toBe(true);
    });
  });
});

describe('base backup runs (#188)', () => {
  beforeEach(async () => {
    await sql`TRUNCATE base_backup_run`.execute(owner.db);
  });

  const cluster = '7724424715531329579';
  const done = {
    fileName: `pms-20261228T183555Z-base-${cluster}-000000010000000000000004.tar.gpg`,
    startWal: '000000010000000000000004',
    sizeBytes: 4_846_432,
    sha256: 'c'.repeat(64),
  };

  it("knows this database's cluster, its timeline, and that it is not recovering", async () => {
    expect(await repo.systemIdentifier(owner.db)).toMatch(/^[0-9]{1,20}$/);
    expect(await repo.currentTimeline(owner.db)).toBeGreaterThanOrEqual(1);
    expect(await repo.recoveryState(owner.db)).toEqual({ inRecovery: false, lastReplayedAt: null });
  });

  it("records a run from start to success, and the cluster's history says so", async () => {
    const id = await repo.insertBaseRun(owner.db, new Date('2026-12-28T18:35:55Z'), cluster);
    await repo.markBaseSucceeded(owner.db, id, done);
    const [run] = await repo.recentBaseRuns(owner.db, 5);
    expect(run).toMatchObject({ status: 'succeeded', file_name: done.fileName, start_wal: done.startWal });
    expect(await repo.baseHistory(owner.db, cluster)).toEqual({
      lastSucceededAt: new Date('2026-12-28T18:35:55Z'),
      lastFailedAt: null,
      lastSucceededTimeline: 1,
    });
    // Another cluster (the database before a restore from a dump) has no base backup yet.
    expect(await repo.baseHistory(owner.db, '1')).toEqual({
      lastSucceededAt: null,
      lastFailedAt: null,
      lastSucceededTimeline: null,
    });

    // After a point-in-time restore, the newest base backup is on the new timeline.
    const later = await repo.insertBaseRun(owner.db, new Date('2026-12-29T09:00:00Z'), cluster);
    await repo.markBaseSucceeded(owner.db, later, {
      ...done,
      fileName: `pms-20261229T090000Z-base-${cluster}-000000020000000000000009.tar.gpg`,
      startWal: '000000020000000000000009',
    });
    expect((await repo.baseHistory(owner.db, cluster)).lastSucceededTimeline).toBe(2);
  });

  it('remembers a failure until a later one succeeds, and fails a run a stopped service left running', async () => {
    const failed = await repo.insertBaseRun(owner.db, new Date('2026-12-28T18:00:00Z'), cluster);
    await repo.markBaseFailed(owner.db, failed, 'WAL archiving is failing');
    expect((await repo.baseHistory(owner.db, cluster)).lastFailedAt).not.toBeNull();
    // A failure is dated by when it ended (now), so the later success is started after it.
    const later = await repo.insertBaseRun(owner.db, new Date(Date.now() + 60_000), cluster);
    await repo.markBaseSucceeded(owner.db, later, done);
    expect((await repo.baseHistory(owner.db, cluster)).lastFailedAt).toBeNull();

    const abandoned = await repo.insertBaseRun(owner.db, new Date(), cluster);
    expect(await repo.failAbandonedBaseRuns(owner.db)).toBe(1);
    const runs = await repo.recentBaseRuns(owner.db, 5);
    expect(runs.find((run) => run.id === abandoned)).toMatchObject({ status: 'failed' });
  });

  it('refuses a success without its file, or with a name that is not a base backup', async () => {
    const id = await repo.insertBaseRun(owner.db, new Date(), cluster);
    await expect(
      owner.db
        .updateTable('base_backup_run')
        .set({ status: 'succeeded', finished_at: new Date() })
        .where('id', '=', id)
        .execute(),
    ).rejects.toThrow(/base_backup_run_succeeded/);
    await expect(repo.markBaseSucceeded(owner.db, id, { ...done, fileName: '../../etc/passwd' })).rejects.toThrow(
      /base_backup_run_file_name_check/,
    );
  });

  it('never deletes a run, and lets the API read the runs but not write them', async () => {
    const id = await repo.insertBaseRun(owner.db, new Date(), cluster);
    await expect(owner.db.deleteFrom('base_backup_run').where('id', '=', id).execute()).rejects.toThrow(
      /never deleted/,
    );
    expect(await repo.recentBaseRuns(app.db, 5)).toHaveLength(1);
    await expect(repo.insertBaseRun(app.db, new Date(), cluster)).rejects.toThrow(/permission denied/);
    await expect(repo.markBaseFailed(app.db, id, 'forged')).rejects.toThrow(/permission denied/);
  });
});
