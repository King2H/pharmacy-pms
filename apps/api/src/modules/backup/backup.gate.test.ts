import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { resolveTestDatabaseUrls } from '../../tests/testDatabase.js';
import { setupInstallation } from '../organization/organization.service.js';
import { insertRun, markSucceeded } from './backup.repository.js';
import { checkMigrationGate } from './backup.service.js';

/** The guard deploy/migrate.sh runs before migrating (#155), on the real migrations and the test database. */

const { app: database, owner } = openTestDatabases({ max: 2 });
const ownerUrl = resolveTestDatabaseUrls(process.env).ownerUrl;
const realDir = new URL('../../db/migrations/', import.meta.url).pathname;
let nextVersionDir: string;
afterAll(async () => {
  await database.close();
  await owner.close();
  await rm(nextVersionDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetBusinessData(owner);
  await sql`TRUNCATE backup_run`.execute(owner.db);
  // The next version: today's migrations and one more, not yet applied.
  nextVersionDir = await mkdtemp(join(tmpdir(), 'pms-next-'));
  for (const name of await readdir(realDir)) await writeFile(join(nextVersionDir, name), '');
  await writeFile(join(nextVersionDir, '9999_next_version.cjs'), '');
});

async function preUpgradeBackup(minutesAgo: number): Promise<void> {
  const startedAt = new Date(Date.now() - minutesAgo * 60_000);
  const id = await insertRun(owner.db, 'pre_upgrade', startedAt);
  await markSucceeded(owner.db, id, {
    fileName: `pms-${startedAt.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z-pre_upgrade.dump.gpg`,
    sizeBytes: 1,
    sha256: 'b'.repeat(64),
    verification: 'readable',
    checks: null,
  });
}

describe('checkMigrationGate', () => {
  it('migrates a brand-new, empty database: a first install (no table exists yet)', async () => {
    const empty = 'pms_gate_empty_test';
    await sql`DROP DATABASE IF EXISTS ${sql.id(empty)}`.execute(owner.db);
    await sql`CREATE DATABASE ${sql.id(empty)}`.execute(owner.db);
    try {
      const url = new URL(ownerUrl);
      url.pathname = `/${empty}`;
      const gate = await checkMigrationGate(url.toString(), realDir, false);
      expect(gate).toMatchObject({ allowed: true, reason: 'no_pharmacy' });
      expect(gate.pending).toHaveLength((await readdir(realDir)).length);
    } finally {
      await sql`DROP DATABASE IF EXISTS ${sql.id(empty)} WITH (FORCE)`.execute(owner.db);
    }
  });

  it('finds nothing pending on a migrated database, so a restart always goes through', async () => {
    await setupInstallation(database.db, setupRequest());
    expect(await checkMigrationGate(ownerUrl, realDir, false)).toEqual({
      allowed: true,
      reason: 'nothing_pending',
      pending: [],
    });
  });

  it('migrates a database without a pharmacy, as a first install or a restore starts', async () => {
    expect(await checkMigrationGate(ownerUrl, nextVersionDir, false)).toEqual({
      allowed: true,
      reason: 'no_pharmacy',
      pending: ['9999_next_version'],
    });
  });

  it('refuses a new version on a pharmacy without a pre-upgrade backup from the last hour', async () => {
    await setupInstallation(database.db, setupRequest());
    expect(await checkMigrationGate(ownerUrl, nextVersionDir, false)).toEqual({
      allowed: false,
      pending: ['9999_next_version'],
    });
    await preUpgradeBackup(90);
    expect((await checkMigrationGate(ownerUrl, nextVersionDir, false)).allowed).toBe(false);
    // A nightly backup, however recent, is not a pre-upgrade one.
    const nightly = await insertRun(owner.db, 'scheduled', new Date());
    await markSucceeded(owner.db, nightly, {
      fileName: 'pms-20261223T120000Z-scheduled.dump.gpg',
      sizeBytes: 1,
      sha256: 'c'.repeat(64),
      verification: 'readable',
      checks: null,
    });
    expect((await checkMigrationGate(ownerUrl, nextVersionDir, false)).allowed).toBe(false);
    expect(await checkMigrationGate(ownerUrl, nextVersionDir, true)).toMatchObject({
      allowed: true,
      reason: 'override',
    });
  });

  it('lets it through once a pre-upgrade backup from the last hour succeeded', async () => {
    await setupInstallation(database.db, setupRequest());
    await preUpgradeBackup(5);
    expect(await checkMigrationGate(ownerUrl, nextVersionDir, false)).toMatchObject({
      allowed: true,
      reason: 'recent_backup',
    });
  });
});

describe('migrate-guard with the example passwords of deploy/.env.example (#184)', () => {
  const guard = (env: Record<string, string>) =>
    promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(new URL('../../../scripts/migrate-guard.ts', import.meta.url)), realDir],
      { env: { ...process.env, MIGRATE_WITHOUT_BACKUP: '', ...env } },
    ).then(
      ({ stdout }) => ({ code: 0, output: stdout }),
      (error: { code: number; stderr: string }) => ({ code: error.code, output: error.stderr }),
    );

  it('refuses before migrating, naming each address and printing neither password', async () => {
    const result = await guard({
      MIGRATION_DATABASE_URL: 'postgres://pms:change-me-owner@postgres:5432/pms',
      DATABASE_URL: 'postgres://pms_api:change-me-api@postgres:5432/pms',
    });
    expect(result.code).toBe(1);
    expect(result.output).toContain('Not migrating: MIGRATION_DATABASE_URL uses an example password');
    expect(result.output).toContain('Not migrating: DATABASE_URL uses an example password');
    expect(result.output).not.toMatch(/change-me-(owner|api)/);
  });

  it('refuses when only the API user has the example password', async () => {
    const result = await guard({
      MIGRATION_DATABASE_URL: ownerUrl,
      DATABASE_URL: 'postgres://pms_api:change-me-api@postgres:5432/pms',
    });
    expect(result).toMatchObject({ code: 1, output: expect.stringContaining('Not migrating: DATABASE_URL') });
  });

  it('goes on to the backup check with other passwords', async () => {
    const result = await guard({
      MIGRATION_DATABASE_URL: ownerUrl,
      DATABASE_URL: resolveTestDatabaseUrls(process.env).appUrl,
    });
    expect(result.code).toBe(0);
    expect(result.output).not.toContain('example password');
  });
});
