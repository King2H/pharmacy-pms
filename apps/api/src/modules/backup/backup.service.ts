import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, open, readFile, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../../db/database.js';
import type { Queryable } from '../../db/tx.js';
import { verifyAuditChain } from '../audit/index.js';
import { reconcileLedger } from '../inventory/index.js';
import {
  backupFileName,
  filesToDelete,
  isBackupDue,
  isRestoreTestDue,
  lastScheduledMoment,
  type BackupKind,
  type Retention,
} from './backup.policy.js';
import * as repo from './backup.repository.js';

// The backup service (#151): runs in the `backup` container (deploy/compose.yml), on PostgreSQL 18's own
// pg_dump, as the database owner. A backup is one pg_dump stream, encrypted to the owner's public key on its way to
// disk and read back at the same time; no unencrypted copy is ever written. See docs/backup.md.

export interface BackupConfig {
  /** The database owner's address (MIGRATION_DATABASE_URL): pg_dump must read every table. */
  databaseUrl: string;
  /** Where the encrypted files go: a second disk or the USB drive's mount, never the database's own disk. */
  backupDir: string;
  /** The owner's GPG public key. The private key never sits on the server. */
  publicKeyFile: string;
  time: { hour: number; minute: number };
  timeZone: string;
  retention: Retention;
}

export interface BackupOutcome {
  runId: string;
  ok: boolean;
  fileName?: string;
  sizeBytes?: number;
  sha256?: string;
  verification?: 'readable' | 'restored';
  checks?: Record<string, unknown> | null;
  error?: string;
  deleted?: string[];
  /** Set when the backup succeeded but rotation could not delete an old copy. */
  rotationError?: string;
}

const { SCRATCH_DATABASE } = repo;

/** libpq settings for a connection address, so the password travels in the environment, not the command line. */
export function libpqEnvironment(url: string, database?: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  return {
    PGHOST: decodeURIComponent(u.hostname),
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database ?? decodeURIComponent(u.pathname.replace(/^\//, '')),
    PGCONNECT_TIMEOUT: '10',
  };
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

interface Finished {
  name: string;
  code: number | null;
  stderr: string;
}

/** Starts a program and collects the end of what it says on stderr. */
function start(name: string, command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  // A reader that stops early (it failed) closes its input; its own exit code says what happened.
  child.stdin.on('error', () => {});
  const finished = new Promise<Finished>((resolve) => {
    child.on('error', (error) => resolve({ name, code: null, stderr: `${stderr}${error.message}` }));
    child.on('close', (code) => resolve({ name, code, stderr }));
  });
  return { child, finished };
}

function describeFailure(f: Finished): string {
  const said = f.stderr.trim().split('\n').slice(-3).join(' ').trim();
  return `${f.name} failed${f.code === null ? '' : ` (exit ${f.code})`}${said ? `: ${said}` : ''}`;
}

/** Refuses a key file that is missing, is not a public key, or holds a private key (custody: docs/backup.md). */
export async function checkPublicKey(file: string): Promise<void> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`No backup public key at ${file}: put the owner's public key there (docs/backup.md).`);
  }
  if (text.includes('PRIVATE KEY BLOCK')) {
    throw new Error(
      `${file} holds a PRIVATE key. Remove it from the server now; only the public key belongs here (docs/backup.md).`,
    );
  }
  if (!text.includes('BEGIN PGP PUBLIC KEY BLOCK')) {
    throw new Error(`${file} is not an armored GPG public key (docs/backup.md).`);
  }
}

/**
 * Makes one backup. pg_dump's stream goes to gpg (encrypted to the public key, hashed and written under a temporary
 * name) and at the same time to pg_restore, which reads it all back (`readable`) or, for a restore test, restores it
 * into a scratch database where the audit chain and the stock ledger are verified (`restored`). Only when every part
 * succeeds is the file given its name and the run recorded as succeeded; otherwise the partial file is removed and
 * the run recorded as failed with the reason. Rotation then deletes the copies the retention no longer keeps.
 */
export async function runBackup(
  config: BackupConfig,
  kind: BackupKind,
  options: { restoreTest: boolean; now?: () => Date },
): Promise<BackupOutcome> {
  const now = options.now ?? (() => new Date());
  const database = createDatabase(config.databaseUrl, { max: 2 });
  const { db } = database;
  try {
    // Two connections: one holds the lock, the other does the work.
    const outcome = await repo.withBackupLock(db, () => backUpLocked(db, config, kind, options.restoreTest, now));
    if (outcome === null) throw new Error('Another backup is running; try again when it has finished.');
    return outcome;
  } finally {
    await database.close();
  }
}

async function backUpLocked(
  db: Queryable,
  config: BackupConfig,
  kind: BackupKind,
  restoreTest: boolean,
  now: () => Date,
): Promise<BackupOutcome> {
  await repo.failAbandonedRuns(db);
  const startedAt = new Date(Math.floor(now().getTime() / 1000) * 1000);
  const runId = await repo.insertRun(db, kind, startedAt);
  const fileName = backupFileName(startedAt, kind);
  const finalPath = join(config.backupDir, fileName);
  const partialPath = `${finalPath}.partial`;
  let checks: Record<string, unknown> | null = null;
  let gnupgHome: string | null = null;
  let scratchCreated = false;
  const started: ReturnType<typeof start>[] = [];

  try {
    await checkPublicKey(config.publicKeyFile);
    await removeLeftoverPartials(config.backupDir);
    gnupgHome = await mkdtemp(join(tmpdir(), 'pms-gpg-'));

    if (restoreTest) {
      await repo.createScratchDatabase(db);
      scratchCreated = true;
    }

    const env = libpqEnvironment(config.databaseUrl);
    const dump = start('pg_dump', 'pg_dump', ['--format=custom', '--compress=6', '--no-password'], env);
    const encrypt = start(
      'gpg',
      'gpg',
      [
        '--homedir',
        gnupgHome,
        '--batch',
        '--yes',
        '--trust-model',
        'always',
        '--recipient-file',
        config.publicKeyFile,
        '--encrypt',
      ],
      {},
    );
    const reader = restoreTest
      ? start(
          'pg_restore',
          'pg_restore',
          ['--exit-on-error', '--no-password', '--dbname', SCRATCH_DATABASE],
          libpqEnvironment(config.databaseUrl, SCRATCH_DATABASE),
        )
      : start('pg_restore', 'pg_restore', ['--file', '/dev/null'], {});

    started.push(dump, encrypt, reader);
    dump.child.stdout!.pipe(encrypt.child.stdin!);
    dump.child.stdout!.pipe(reader.child.stdin!);
    reader.child.stdout!.resume();

    const hash = createHash('sha256');
    let sizeBytes = 0;
    const file = createWriteStream(partialPath, { flags: 'wx', mode: 0o600 });
    const written = new Promise<void>((resolve, reject) => {
      file.on('error', reject);
      file.on('finish', resolve);
    });
    encrypt.child.stdout!.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      sizeBytes += chunk.length;
    });
    encrypt.child.stdout!.pipe(file);

    const results = await Promise.all([dump.finished, encrypt.finished, reader.finished, written.then(() => null)]);
    const failed = results.filter((r): r is Finished => r !== null && r.code !== 0);
    if (failed.length > 0) throw new Error(failed.map(describeFailure).join('; '));
    if (sizeBytes === 0) throw new Error('gpg wrote nothing');
    await syncFile(partialPath);

    let verification: 'readable' | 'restored' = 'readable';
    if (restoreTest) {
      checks = await verifyRestored(config.databaseUrl);
      if (!checks.ok) throw new Error(`The restored copy failed its checks: ${JSON.stringify(checks)}`);
      verification = 'restored';
    }

    await rename(partialPath, finalPath);
    const sha256 = hash.digest('hex');
    const size = (await stat(finalPath)).size;
    await repo.markSucceeded(db, runId, { fileName, sizeBytes: size, sha256, verification, checks });
    // The backup stands even if rotation cannot delete an old copy; the next run tries again.
    const rotation = await rotate(config).then(
      (deleted) => ({ deleted }),
      (error: unknown) => ({ deleted: [], rotationError: error instanceof Error ? error.message : String(error) }),
    );
    return { runId, ok: true, fileName, sizeBytes: size, sha256, verification, checks, ...rotation };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const program of started) program.child.kill('SIGTERM');
    await Promise.all(started.map((program) => program.finished));
    await unlink(partialPath).catch(() => {});
    await repo.markFailed(db, runId, message, checks);
    return { runId, ok: false, error: message, checks };
  } finally {
    if (gnupgHome) await rm(gnupgHome, { recursive: true, force: true });
    if (scratchCreated) await repo.dropScratchDatabase(db).catch(() => {});
  }
}

/** The checks run on the restored copy: the same ones as `audit-verify` and `ledger-check` on the live database. */
async function verifyRestored(databaseUrl: string): Promise<Record<string, unknown> & { ok: boolean }> {
  const scratch = createDatabase(withDatabase(databaseUrl, SCRATCH_DATABASE), { max: 1 });
  try {
    const audit = await verifyAuditChain(scratch.db);
    const differences = await reconcileLedger(scratch.db);
    const rows = await repo.restoredRowCounts(scratch.db);
    return {
      ok: audit.ok && differences.length === 0,
      auditChain: audit.ok ? 'intact' : 'broken',
      auditEventsChecked: audit.checked,
      ledger: differences.length === 0 ? 'sound' : 'differs',
      ledgerDifferences: differences.length,
      rows,
    };
  } finally {
    await scratch.close();
  }
}

async function syncFile(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** A `.partial` file is what a run that was cut off left; no other run can be writing (the lock is held). */
async function removeLeftoverPartials(dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    if (name.endsWith('.dump.gpg.partial')) await unlink(join(dir, name));
  }
}

/** Deletes the backup files the retention no longer keeps (a run's row stays: the history is evidence). */
export async function rotate(config: Pick<BackupConfig, 'backupDir' | 'retention' | 'timeZone'>): Promise<string[]> {
  const names = await readdir(config.backupDir);
  const doomed = filesToDelete(names, config.retention, config.timeZone);
  for (const name of doomed) await unlink(join(config.backupDir, name));
  return doomed;
}

/** What `run` and the nightly loop print and log. */
export function summarize(outcome: BackupOutcome): string {
  if (!outcome.ok) return `Backup FAILED: ${outcome.error}`;
  const mb = ((outcome.sizeBytes ?? 0) / 1_048_576).toFixed(1);
  const verified =
    outcome.verification === 'restored'
      ? 'restored as a test: audit chain intact, stock ledger sound'
      : 'read back in full';
  const removed =
    outcome.deleted && outcome.deleted.length > 0 ? `; rotation removed ${outcome.deleted.length} old file(s)` : '';
  const warning = outcome.rotationError ? ` WARNING: rotation failed: ${outcome.rotationError}` : '';
  return `Backup written: ${outcome.fileName} (${mb} MB, sha256 ${outcome.sha256}), ${verified}${removed}.${warning}`;
}

/**
 * The nightly loop: every minute, makes the scheduled backup if it is due (it also catches up one missed while the
 * server was off), restoring it as a test once a week. Never returns unless stopped.
 */
export async function runSchedule(
  config: BackupConfig,
  log: (message: string) => void,
  signal: AbortSignal,
  everyMs = 60_000,
): Promise<void> {
  const database = createDatabase(config.databaseUrl, { max: 1 });
  try {
    while (!signal.aborted) {
      try {
        const now = new Date();
        const past = await repo.history(database.db);
        if (isBackupDue(now, lastScheduledMoment(now, config.time, config.timeZone), past)) {
          const outcome = await runBackup(config, 'scheduled', { restoreTest: isRestoreTestDue(now, past) });
          log(summarize(outcome));
        }
      } catch (error) {
        log(`Backup check failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, everyMs);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  } finally {
    await database.close();
  }
}
