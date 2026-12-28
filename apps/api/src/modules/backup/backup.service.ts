import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createDatabase } from '../../db/database.js';
import type { Queryable } from '../../db/tx.js';
import { verifyAuditChain } from '../audit/index.js';
import { reconcileLedger } from '../inventory/index.js';
import {
  backupFileName,
  baseBackupFileName,
  baseBackupsToDelete,
  chooseBaseBackup,
  postgresTimestamp,
  RECOVER_TO_LATEST,
  type RecoveryTarget,
  walToRestore,
  isBaseBackupDue,
  migrationGate,
  startWalOfLabel,
  walToDelete,
  type MigrationGate,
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
  /** deploy/.env and Caddy's data, archived (encrypted) with every backup; skipped if not mounted. */
  configDir: string;
  /** The database's volume, mounted read-only, only to report the space left on its disk (#155). */
  databaseDir: string;
  /** How many base backups to keep (#188); the archived WAL the oldest of them needs is kept with them. */
  keepBase: number;
  /**
   * Who owns the WAL archive folder: PostgreSQL's own user, which writes it (deploy/postgres/archive-wal.sh). Null
   * leaves the owner as it is (tests).
   */
  walOwner: string | null;
}

/** The WAL archive, in the backup folder: one folder per database cluster (its system identifier). */
export const WAL_FOLDER = 'wal';

/** The configuration archive: one file, replaced by every successful backup. */
export const CONFIG_ARCHIVE = 'pms-config-latest.tar.gpg';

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
  /** Whether the configuration archive was written with it, or why not. */
  configArchive?: 'written' | 'not mounted' | { error: string };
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
      checks = await verifyDatabase(withDatabase(config.databaseUrl, SCRATCH_DATABASE));
      if (!checks.ok) throw new Error(`The restored copy failed its checks: ${JSON.stringify(checks)}`);
      verification = 'restored';
    }

    await rename(partialPath, finalPath);
    const sha256 = hash.digest('hex');
    const size = (await stat(finalPath)).size;
    await repo.markSucceeded(db, runId, { fileName, sizeBytes: size, sha256, verification, checks });
    // Like rotation, the configuration archive never undoes a backup that succeeded; its outcome is reported.
    const configArchive = await writeConfigArchive(config, gnupgHome).catch((error: unknown) => ({
      error: error instanceof Error ? error.message : String(error),
    }));
    // The backup stands even if rotation cannot delete an old copy; the next run tries again.
    const rotation = await rotate(config).then(
      (deleted) => ({ deleted }),
      (error: unknown) => ({ deleted: [], rotationError: error instanceof Error ? error.message : String(error) }),
    );
    return { runId, ok: true, fileName, sizeBytes: size, sha256, verification, checks, configArchive, ...rotation };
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

/**
 * The checks run on a restored copy (the weekly test, and every restore): the audit chain and the stock ledger, the
 * same code as `audit-verify` and `ledger-check`, and every attachment's content against its stored SHA-256.
 */
async function verifyDatabase(url: string): Promise<Record<string, unknown> & { ok: boolean }> {
  const restored = createDatabase(url, { max: 1 });
  try {
    const audit = await verifyAuditChain(restored.db);
    const differences = await reconcileLedger(restored.db);
    const rows = await repo.restoredRowCounts(restored.db);
    return {
      ok: audit.ok && differences.length === 0 && rows.attachmentsChanged === 0,
      auditChain: audit.ok ? 'intact' : 'broken',
      auditEventsChecked: audit.checked,
      ledger: differences.length === 0 ? 'sound' : 'differs',
      ledgerDifferences: differences.length,
      attachments: rows.attachmentsChanged === 0 ? 'intact' : 'changed',
      rows,
    };
  } finally {
    await restored.close();
  }
}

/** Runs one program to the end, feeding it `input`; throws with what it said if it fails. */
async function runToEnd(name: string, command: string, args: string[], input = ''): Promise<void> {
  const program = start(name, command, args, {});
  program.child.stdin!.end(input);
  program.child.stdout!.resume();
  const result = await program.finished;
  if (result.code !== 0) throw new Error(describeFailure(result));
}

/**
 * Archives the configuration a new server needs to take over (deploy/.env with its passwords, and Caddy's data, whose
 * certificate authority the counter PCs trust), encrypted to the owner's public key like the backups.
 */
async function writeConfigArchive(config: BackupConfig, gnupgHome: string | null): Promise<'written' | 'not mounted'> {
  const entries = (await readdir(config.configDir).catch(() => [] as string[])).filter((n) => !n.startsWith('.'));
  if (entries.length === 0 || gnupgHome === null) return 'not mounted';
  const target = join(config.backupDir, CONFIG_ARCHIVE);
  const partial = `${target}.partial`;
  const tar = start('tar', 'tar', ['--create', '--directory', config.configDir, ...entries.sort()], {});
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
  tar.child.stdin!.end();
  tar.child.stdout!.pipe(encrypt.child.stdin!);
  const file = createWriteStream(partial, { mode: 0o600 });
  const written = new Promise<null>((resolve, reject) => {
    file.on('error', reject);
    file.on('finish', () => resolve(null));
  });
  encrypt.child.stdout!.pipe(file);
  try {
    const results = await Promise.all([tar.finished, encrypt.finished, written]);
    const failed = results.filter((r): r is Finished => r !== null && r.code !== 0);
    if (failed.length > 0) throw new Error(failed.map(describeFailure).join('; '));
    await syncFile(partial);
    await rename(partial, target);
    return 'written';
  } catch (error) {
    await unlink(partial).catch(() => {});
    throw error;
  }
}

export interface RestoreOptions {
  /** The encrypted backup: a file name in the backup folder, or a path. */
  file: string;
  /** The owner's private key, brought to the server only for the restore. */
  privateKeyFile: string;
  /** Its passphrase, handed to gpg on a pipe (never an argument or an environment variable). */
  passphrase: string;
  /** Replace a database that already holds a pharmacy (only after the person confirmed it). */
  replace: boolean;
}

export interface RestoreOutcome {
  file: string;
  checks: Record<string, unknown> & { ok: boolean };
}

/**
 * Restores a backup into the server's database (#151 part 2, docs/restore.md). The whole file is decrypted once
 * first, so a wrong key or passphrase, or a damaged file, changes nothing. Then the database is replaced by an empty
 * one and the dump restored into it in a single transaction, so a failure leaves an empty database, never a
 * half-restored one. Refuses a database that already holds a pharmacy unless `replace` is set. The restored copy is
 * then verified like the weekly restore test; a copy that fails its checks is reported, not hidden.
 */
export async function restoreBackup(config: BackupConfig, options: RestoreOptions): Promise<RestoreOutcome> {
  const file = options.file.includes('/') ? options.file : join(config.backupDir, options.file);
  if (!/\.dump\.gpg$/.test(file)) throw new Error(`${file} is not a backup (a .dump.gpg file).`);
  await stat(file).catch(() => {
    throw new Error(`No backup at ${file}.`);
  });
  await checkPrivateKey(options.privateKeyFile);

  const name = decodeURIComponent(new URL(config.databaseUrl).pathname.replace(/^\//, ''));
  const target = createDatabase(config.databaseUrl, { max: 1 });
  try {
    if ((await repo.holdsPharmacy(target.db)) && !options.replace) {
      throw new Error(
        `The database "${name}" already holds a pharmacy. Restoring would replace all of its data; ` +
          'run again with --replace only if that is intended (docs/restore.md).',
      );
    }
  } finally {
    await target.close();
  }

  const gnupgHome = await mkdtemp(join(tmpdir(), 'pms-gpg-'));
  try {
    const loopback = ['--homedir', gnupgHome, '--batch', '--pinentry-mode', 'loopback', '--passphrase-fd', '0'];
    await runToEnd('gpg --import', 'gpg', [...loopback, '--import', options.privateKeyFile], `${options.passphrase}\n`);
    // Decrypt it all once before touching the database: a wrong key or passphrase, or a damaged file, stops here with
    // the current database untouched (gpg checks the file's integrity to its end).
    await runToEnd(
      'gpg --decrypt',
      'gpg',
      [...loopback, '--output', '/dev/null', '--decrypt', file],
      `${options.passphrase}\n`,
    );

    const maintenance = createDatabase(withDatabase(config.databaseUrl, 'postgres'), { max: 1 });
    try {
      await repo.recreateDatabase(maintenance.db, name);
    } finally {
      await maintenance.close();
    }

    const decrypt = start('gpg --decrypt', 'gpg', [...loopback, '--decrypt', file], {});
    decrypt.child.stdin!.end(`${options.passphrase}\n`);
    const restore = start(
      'pg_restore',
      'pg_restore',
      ['--exit-on-error', '--single-transaction', '--no-password', '--dbname', name],
      libpqEnvironment(config.databaseUrl),
    );
    decrypt.child.stdout!.pipe(restore.child.stdin!);
    restore.child.stdout!.resume();
    const results = await Promise.all([decrypt.finished, restore.finished]);
    const failed = results.filter((r) => r.code !== 0);
    if (failed.length > 0) {
      throw new Error(`${failed.map(describeFailure).join('; ')}. The database "${name}" was left empty.`);
    }
  } finally {
    await rm(gnupgHome, { recursive: true, force: true });
  }

  return { file, checks: await verifyDatabase(config.databaseUrl) };
}

async function checkPrivateKey(path: string): Promise<void> {
  const key = await readFile(path, 'utf8').catch(() => {
    throw new Error(`No private key at ${path}.`);
  });
  if (!key.includes('BEGIN PGP PRIVATE KEY BLOCK')) {
    throw new Error(`${path} is not an armored GPG private key (docs/restore.md).`);
  }
}

export interface RecoverOptions {
  /** The moment to bring the database back to, or the end of the archived WAL. */
  target: RecoveryTarget;
  /** The folder with the base backups and their `wal` folder: the backup disk, or a copy of it. */
  from: string;
  /** PostgreSQL's data directory, on the database's volume (PGDATA). */
  dataDir: string;
  /** PostgreSQL's user, which must own the data directory and runs the recovering server; null runs as this user. */
  osUser: string | null;
  privateKeyFile: string;
  /** Handed to gpg on a pipe (never an argument or an environment variable). */
  passphrase: string;
  /** Move a database that is already there aside (it is kept, not deleted). */
  replace: boolean;
  log?: (message: string) => void;
}

export interface RecoverOutcome {
  baseBackup: string;
  walFiles: number;
  /** When the last transaction the recovery replayed was committed: the moment the database now stands at. */
  lastTransactionAt: Date | null;
  /** The new timeline the recovered database continues on. */
  timeline: number;
  /** Where the database that was there before was moved, with --replace. */
  movedAside: string | null;
  seconds: number;
  checks: Record<string, unknown> & { ok: boolean };
}

const WAL_SEGMENT_BYTES = 16 * 1024 * 1024;

/**
 * Point-in-time restore (#188 part 2, docs/restore.md): rebuilds PostgreSQL's data directory from the newest base
 * backup before the target, replays the archived WAL up to the target (or all of it) in a temporary server that only
 * this command can reach, checks the result as a dump restore is checked, and shuts that server down cleanly. Run
 * with the postgres service stopped; started again afterwards, it continues on a new timeline.
 *
 * Everything is decrypted here, as root, with the private key only in a temporary keyring: PostgreSQL's own user
 * never sees the key. If anything fails before the database is checked, the new data directory is removed and a
 * database moved aside with --replace is put back.
 */
export async function recoverToPoint(config: BackupConfig, options: RecoverOptions): Promise<RecoverOutcome> {
  const startedAt = Date.now();
  const log = options.log ?? (() => {});
  const names = await readdir(options.from).catch(() => {
    throw new Error(`No backups at ${options.from}.`);
  });
  const base = chooseBaseBackup(names, options.target);
  if (!base) {
    throw new Error(
      options.target === RECOVER_TO_LATEST
        ? `No base backup in ${options.from}.`
        : `No base backup in ${options.from} started before ${options.target.toISOString()}: a point-in-time ` +
            'restore reaches back only to the oldest base backup kept (docs/backup.md).',
    );
  }
  const walDir = join(options.from, WAL_FOLDER, base.systemIdentifier);
  const wal = walToRestore(await readdir(walDir).catch(() => []), base.startWal);
  if (!wal.includes(base.startWal)) {
    throw new Error(`${walDir} does not hold ${base.startWal}, the first WAL segment ${base.name} needs.`);
  }
  await checkPrivateKey(options.privateKeyFile);

  const root = dirname(options.dataDir);
  await mkdir(root, { recursive: true });
  const staging = join(root, 'recovery-wal');
  const segments = wal.filter((name) => !name.endsWith('.history')).length;
  const needed = segments * WAL_SEGMENT_BYTES + (await stat(join(options.from, base.name))).size;
  const disk = await statfs(root);
  if (disk.bavail * disk.bsize < needed) {
    throw new Error(
      `Not enough space on the database's disk: at least ${Math.ceil(needed / 1_048_576)} MB are needed for the ` +
        `base backup and ${segments} WAL segment(s). Nothing was changed.`,
    );
  }

  let movedAside: string | null = null;
  const existing = await readdir(options.dataDir).catch(() => null);
  if (existing && existing.length > 0) {
    if (!options.replace) {
      throw new Error(
        `${options.dataDir} already holds a database. To restore over it, stop the postgres service and run again ` +
          'with --replace: it is moved aside, not deleted (docs/restore.md).',
      );
    }
    if (existing.includes('postmaster.pid')) {
      throw new Error(
        'PostgreSQL is running on this database, or was not shut down cleanly: stop the postgres service first ' +
          '(docs/restore.md). Nothing was changed.',
      );
    }
    movedAside = `${options.dataDir}.before-recovery-${new Date(startedAt).toISOString().replace(/[-:.]/g, '')}`;
    await rename(options.dataDir, movedAside);
    log(`The database that was there is kept at ${movedAside}.`);
  }

  const gnupgHome = await mkdtemp(join(tmpdir(), 'pms-gpg-'));
  const socketDir = await mkdtemp(join(tmpdir(), 'pms-recovery-'));
  let server: ReturnType<typeof start> | null = null;
  let database: ReturnType<typeof createDatabase> | null = null;
  try {
    const loopback = ['--homedir', gnupgHome, '--batch', '--pinentry-mode', 'loopback', '--passphrase-fd', '0'];
    const secret = `${options.passphrase}\n`;
    await runToEnd('gpg --import', 'gpg', [...loopback, '--import', options.privateKeyFile], secret);

    log(`Unpacking ${base.name}…`);
    await rm(options.dataDir, { recursive: true, force: true });
    await mkdir(options.dataDir, { mode: 0o700 });
    const decrypt = start('gpg --decrypt', 'gpg', [...loopback, '--decrypt', join(options.from, base.name)], {});
    decrypt.child.stdin!.end(secret);
    const unpack = start('tar', 'tar', ['--extract', '--file=-', '--directory', options.dataDir], {});
    decrypt.child.stdout!.pipe(unpack.child.stdin!);
    unpack.child.stdout!.resume();
    const unpacked = (await Promise.all([decrypt.finished, unpack.finished])).filter((r) => r.code !== 0);
    if (unpacked.length > 0) throw new Error(unpacked.map(describeFailure).join('; '));

    log(`Decrypting ${wal.length} archived WAL file(s)…`);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { mode: 0o700 });
    for (const name of wal) {
      await runToEnd(
        `gpg --decrypt ${name}`,
        'gpg',
        [...loopback, '--output', join(staging, name), '--decrypt', join(walDir, `${name}.gpg`)],
        secret,
      );
    }

    await writeFile(join(options.dataDir, 'recovery.signal'), '');
    await chmod(options.dataDir, 0o700);
    if (options.osUser) {
      for (const path of [options.dataDir, staging, socketDir]) {
        await runToEnd('chown', 'chown', ['-R', `${options.osUser}:`, path]);
      }
    }

    // A server for this command alone: no network, no archiving (the live server archives the new timeline).
    const settings = [
      `restore_command=cp ${staging}/%f %p`,
      'recovery_target_action=promote',
      'archive_mode=off',
      'listen_addresses=',
      `unix_socket_directories=${socketDir}`,
      ...(options.target === RECOVER_TO_LATEST ? [] : [`recovery_target_time=${postgresTimestamp(options.target)}`]),
    ].flatMap((setting) => ['-c', setting]);
    const postgres = ['postgres', '-D', options.dataDir, ...settings];
    server = options.osUser
      ? start('postgres', 'gosu', [options.osUser, ...postgres], {})
      : start('postgres', postgres[0]!, postgres.slice(1), {});
    server.child.stdin!.end();
    server.child.stdout!.resume();
    let exited: Finished | null = null;
    void server.finished.then((result) => {
      exited = result;
    });

    const url = new URL(config.databaseUrl);
    const socketUrl =
      `postgres://${url.username}@localhost/${url.pathname.replace(/^\//, '')}` +
      `?host=${encodeURIComponent(socketDir)}`;
    log('Replaying the archived WAL…');
    let state: { inRecovery: boolean; lastReplayedAt: Date | null } | null = null;
    let lastReport = Date.now();
    for (;;) {
      if (exited) {
        const result: Finished = exited;
        throw new Error(`The recovering server stopped: ${result.stderr.trim().split('\n').slice(-3).join(' ')}`);
      }
      try {
        database ??= createDatabase(socketUrl, { max: 1 });
        state = await repo.recoveryState(database.db);
        if (!state.inRecovery) break;
      } catch {
        // Not accepting connections yet: still starting, or not yet consistent.
        await database?.close().catch(() => {});
        database = null;
      }
      if (Date.now() - lastReport > 60_000) {
        log(`Still replaying${state?.lastReplayedAt ? `, at ${state.lastReplayedAt.toISOString()}` : ''}…`);
        lastReport = Date.now();
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const timeline = await repo.currentTimeline(database.db);
    await database.close();
    database = null;

    log('Checking the restored database…');
    const checks = await verifyDatabase(socketUrl);

    server.child.kill('SIGINT'); // fast shutdown: a clean checkpoint, nothing left to recover at the next start
    const stopped = await server.finished;
    server = null;
    if (stopped.code !== 0) throw new Error(`The recovering server did not stop cleanly: ${describeFailure(stopped)}`);
    await markHistoryForArchiving(options.dataDir, options.osUser);

    return {
      baseBackup: base.name,
      walFiles: wal.length,
      lastTransactionAt: state.lastReplayedAt,
      timeline,
      movedAside,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      checks,
    };
  } catch (error) {
    await database?.close().catch(() => {});
    if (server) {
      server.child.kill('SIGKILL');
      await server.finished;
    }
    await rm(options.dataDir, { recursive: true, force: true });
    if (movedAside) await rename(movedAside, options.dataDir);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${message}. ${movedAside ? 'The database that was there was put back.' : 'No database was left behind.'}`,
      { cause: error },
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(socketDir, { recursive: true, force: true });
    await rm(gnupgHome, { recursive: true, force: true });
  }
}

/**
 * The recovery wrote the new timeline's history file, but did not archive it (archiving was off). Marked ready, the
 * live server archives it when it starts, so a later point-in-time restore can follow this timeline.
 */
async function markHistoryForArchiving(dataDir: string, osUser: string | null): Promise<void> {
  const walDir = join(dataDir, 'pg_wal');
  const status = join(walDir, 'archive_status');
  const done = new Set(await readdir(status).catch(() => []));
  for (const name of await readdir(walDir)) {
    if (!/^[0-9A-F]{8}\.history$/.test(name) || done.has(`${name}.done`) || done.has(`${name}.ready`)) continue;
    const ready = join(status, `${name}.ready`);
    await writeFile(ready, '');
    if (osUser) await runToEnd('chown', 'chown', [`${osUser}:`, ready]);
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
    if (/\.(dump|tar)\.gpg\.partial$/.test(name)) await unlink(join(dir, name));
  }
}

/** Deletes the backup files the retention no longer keeps (a run's row stays: the history is evidence). */
export async function rotate(config: Pick<BackupConfig, 'backupDir' | 'retention' | 'timeZone'>): Promise<string[]> {
  const names = await readdir(config.backupDir);
  const doomed = filesToDelete(names, config.retention, config.timeZone);
  for (const name of doomed) await unlink(join(config.backupDir, name));
  return doomed;
}

// Continuous WAL archiving and base backups (#188, CA-11, docs/backup.md). PostgreSQL itself archives every WAL
// segment, encrypted, into the WAL folder (deploy/postgres/archive-wal.sh); this service makes that folder writable
// for it, takes a base backup once a week, and prunes what the kept base backups no longer need.

export interface BaseBackupOutcome {
  runId: string;
  ok: boolean;
  fileName?: string;
  sizeBytes?: number;
  sha256?: string;
  startWal?: string;
  error?: string;
  pruned?: PruneOutcome;
  /** Set when the base backup succeeded but pruning failed; the next run tries again. */
  pruneError?: string;
}

export interface PruneOutcome {
  baseBackups: string[];
  walFiles: number;
  walFolders: string[];
}

/** A base backup that has not finished by then is stopped: it must never hold the backup lock all night. */
export const BASE_BACKUP_TIMEOUT_MS = 4 * 60 * 60_000;

/**
 * Makes the WAL archive folder, owned by PostgreSQL's user, which writes into it; only that user and root can read
 * it (the files are encrypted anyway). Until it exists PostgreSQL keeps the WAL and tries again.
 */
export async function ensureWalArchiveFolder(config: Pick<BackupConfig, 'backupDir' | 'walOwner'>): Promise<string> {
  const folder = join(config.backupDir, WAL_FOLDER);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (config.walOwner) await runToEnd('chown', 'chown', [`${config.walOwner}:`, folder]);
  await chmod(folder, 0o700);
  return folder;
}

/** Refuses a base backup that would wait forever for WAL that is not being archived. */
/**
 * How long a base backup waits for failing archiving to recover. PostgreSQL retries a failed segment every minute: at
 * a server's first start it can try before this service has made the WAL folder, and that must not cost a base
 * backup (the next attempt would be 15 minutes later).
 */
export const ARCHIVE_RECOVERY_WAIT_MS = 150_000;

async function checkArchiving(db: Queryable): Promise<void> {
  let archiver = await repo.archiverState(db);
  if (archiver.mode === 'off') {
    throw new Error('WAL archiving is off: PostgreSQL must run with archive_mode=on (deploy/compose.yml)');
  }
  const until = Date.now() + ARCHIVE_RECOVERY_WAIT_MS;
  while (archiver.failing && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    archiver = await repo.archiverState(db);
  }
  if (archiver.failing) {
    throw new Error(
      `WAL archiving is failing (last failure ${archiver.lastFailedWal ?? '?'} at ` +
        `${archiver.lastFailedAt?.toISOString() ?? '?'}): see the postgres service's log (docs/backup.md)`,
    );
  }
}

/**
 * Takes one base backup (#188): pg_basebackup's tar stream (without WAL, which is archived) goes to gpg, encrypted to
 * the owner's public key on its way to disk, and at the same time to tar, which reads it all back and takes out its
 * `backup_label`. The file is named, with the first WAL segment it needs, only when every part succeeded and that
 * segment is in the archive. Then the base backups and WAL the retention no longer keeps are deleted.
 */
export async function runBaseBackup(
  config: BackupConfig,
  options: { now?: () => Date } = {},
): Promise<BaseBackupOutcome> {
  const now = options.now ?? (() => new Date());
  const database = createDatabase(config.databaseUrl, { max: 2 });
  const { db } = database;
  try {
    const outcome = await repo.withBackupLock(db, () => baseBackUpLocked(db, config, now));
    if (outcome === null) throw new Error('Another backup is running; try again when it has finished.');
    return outcome;
  } finally {
    await database.close();
  }
}

async function baseBackUpLocked(db: Queryable, config: BackupConfig, now: () => Date): Promise<BaseBackupOutcome> {
  await repo.failAbandonedBaseRuns(db);
  const startedAt = new Date(Math.floor(now().getTime() / 1000) * 1000);
  const systemIdentifier = await repo.systemIdentifier(db);
  const runId = await repo.insertBaseRun(db, startedAt, systemIdentifier);
  const stamp = startedAt
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
  const partialPath = join(config.backupDir, `pms-${stamp}-base.tar.gpg.partial`);
  let gnupgHome: string | null = null;
  const started: ReturnType<typeof start>[] = [];
  let timer: NodeJS.Timeout | undefined;

  try {
    await checkPublicKey(config.publicKeyFile);
    await checkArchiving(db);
    const walFolder = join(await ensureWalArchiveFolder(config), systemIdentifier);
    await removeLeftoverPartials(config.backupDir);
    gnupgHome = await mkdtemp(join(tmpdir(), 'pms-gpg-'));

    const base = start(
      'pg_basebackup',
      'pg_basebackup',
      [
        '--pgdata=-',
        '--format=tar',
        '--wal-method=none',
        '--checkpoint=fast',
        '--label=pms base backup',
        '--no-password',
      ],
      libpqEnvironment(config.databaseUrl),
    );
    const encrypt = start('gpg', 'gpg', encryptArgs(gnupgHome, config.publicKeyFile), {});
    const reader = start('tar', 'tar', ['--extract', '--to-stdout', '--file=-', 'backup_label'], {});
    started.push(base, encrypt, reader);
    base.child.stdin!.end();
    base.child.stdout!.pipe(encrypt.child.stdin!);
    base.child.stdout!.pipe(reader.child.stdin!);
    let label = '';
    reader.child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      label += chunk;
    });
    timer = setTimeout(() => {
      for (const program of started) program.child.kill('SIGTERM');
    }, BASE_BACKUP_TIMEOUT_MS);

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

    const results = await Promise.all([base.finished, encrypt.finished, reader.finished, written.then(() => null)]);
    clearTimeout(timer);
    const failed = results.filter((r): r is Finished => r !== null && r.code !== 0);
    if (failed.length > 0) throw new Error(failed.map(describeFailure).join('; '));
    if (sizeBytes === 0) throw new Error('gpg wrote nothing');
    const startWal = startWalOfLabel(label);
    // PostgreSQL waits for the backup's last WAL segment to be archived; the first one must be there too.
    await stat(join(walFolder, `${startWal}.gpg`)).catch(() => {
      throw new Error(`The first WAL segment the base backup needs, ${startWal}, is not in the archive`);
    });
    await syncFile(partialPath);

    const fileName = baseBackupFileName(startedAt, systemIdentifier, startWal);
    await rename(partialPath, join(config.backupDir, fileName));
    const sha256 = hash.digest('hex');
    const size = (await stat(join(config.backupDir, fileName))).size;
    await repo.markBaseSucceeded(db, runId, { fileName, startWal, sizeBytes: size, sha256 });
    // The base backup stands even if pruning cannot delete an old file; the next run tries again.
    const pruning = await pruneBaseBackups(config, systemIdentifier).then(
      (pruned) => ({ pruned }),
      (error: unknown) => ({ pruneError: error instanceof Error ? error.message : String(error) }),
    );
    return { runId, ok: true, fileName, sizeBytes: size, sha256, startWal, ...pruning };
  } catch (error) {
    clearTimeout(timer);
    const message = error instanceof Error ? error.message : String(error);
    for (const program of started) program.child.kill('SIGTERM');
    await Promise.all(started.map((program) => program.finished));
    await unlink(partialPath).catch(() => {});
    await repo.markBaseFailed(db, runId, message);
    return { runId, ok: false, error: message };
  } finally {
    if (gnupgHome) await rm(gnupgHome, { recursive: true, force: true });
  }
}

function encryptArgs(gnupgHome: string, publicKeyFile: string): string[] {
  return [
    '--homedir',
    gnupgHome,
    '--batch',
    '--yes',
    '--trust-model',
    'always',
    '--recipient-file',
    publicKeyFile,
    '--encrypt',
  ];
}

/**
 * Deletes the base backups beyond the newest `keepBase`, then the archived WAL that none of the kept ones needs
 * (walToDelete): older segments of each cluster, and the folders of other clusters with no base backup kept.
 */
export async function pruneBaseBackups(
  config: Pick<BackupConfig, 'backupDir' | 'keepBase'>,
  currentSystemIdentifier: string,
): Promise<PruneOutcome> {
  const names = await readdir(config.backupDir);
  const doomed = baseBackupsToDelete(names, config.keepBase);
  for (const name of doomed) await unlink(join(config.backupDir, name));
  const kept = names.filter((name) => !doomed.includes(name));

  const walRoot = join(config.backupDir, WAL_FOLDER);
  const folders = new Map<string, string[]>();
  for (const entry of await readdir(walRoot, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) folders.set(entry.name, await readdir(join(walRoot, entry.name)));
  }
  const wal = walToDelete(folders, kept, currentSystemIdentifier);
  for (const file of wal.files) await unlink(join(walRoot, file.folder, file.name));
  for (const folder of wal.folders) await rm(join(walRoot, folder), { recursive: true, force: true });
  return { baseBackups: doomed, walFiles: wal.files.length, walFolders: wal.folders };
}

/** What `base` and the nightly loop print and log. */
export function summarizeBase(outcome: BaseBackupOutcome): string {
  if (!outcome.ok) return `Base backup FAILED: ${outcome.error}`;
  const mb = ((outcome.sizeBytes ?? 0) / 1_048_576).toFixed(1);
  const p = outcome.pruned;
  const removed =
    p && (p.baseBackups.length > 0 || p.walFiles > 0 || p.walFolders.length > 0)
      ? `; pruning removed ${p.baseBackups.length} base backup(s), ${p.walFiles} WAL file(s) and ${p.walFolders.length} old cluster folder(s)`
      : '';
  const warning = outcome.pruneError ? ` WARNING: pruning failed: ${outcome.pruneError}` : '';
  return `Base backup written: ${outcome.fileName} (${mb} MB, sha256 ${outcome.sha256}), read back in full, from WAL ${outcome.startWal}${removed}.${warning}`;
}

/** What `run` and the nightly loop print and log. */
export function summarize(outcome: BackupOutcome): string {
  if (!outcome.ok) return `Backup FAILED: ${outcome.error}`;
  const mb = ((outcome.sizeBytes ?? 0) / 1_048_576).toFixed(1);
  const verified =
    outcome.verification === 'restored'
      ? 'restored as a test: audit chain intact, stock ledger sound, attachments intact'
      : 'read back in full';
  const removed =
    outcome.deleted && outcome.deleted.length > 0 ? `; rotation removed ${outcome.deleted.length} old file(s)` : '';
  const warnings = [
    outcome.rotationError ? ` WARNING: rotation failed: ${outcome.rotationError}` : '',
    typeof outcome.configArchive === 'object'
      ? ` WARNING: configuration archive failed: ${outcome.configArchive.error}`
      : '',
    outcome.configArchive === 'not mounted' ? ' (no configuration mounted: configuration archive skipped)' : '',
  ].join('');
  return `Backup written: ${outcome.fileName} (${mb} MB, sha256 ${outcome.sha256}), ${verified}${removed}.${warnings}`;
}

/**
 * The nightly loop: every minute, makes the scheduled backup if it is due (it also catches up one missed while the
 * server was off), restoring it as a test once a week. Never returns unless stopped.
 */
/** Free and total space on the disk holding `path`, as an unprivileged writer sees it; null if it is not there. */
async function diskSpace(path: string): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    const fs = await statfs(path);
    return { freeBytes: fs.bavail * fs.bsize, totalBytes: fs.blocks * fs.bsize };
  } catch {
    return null;
  }
}

/** Tells the status page (#155) that the service is alive, and how much space is left where it writes. */
async function reportStatus(db: Queryable, config: BackupConfig): Promise<void> {
  const backupDisk = await diskSpace(config.backupDir);
  if (!backupDisk) throw new Error(`The backup folder ${config.backupDir} is not there`);
  await repo.reportServiceStatus(db, {
    checkedAt: new Date(),
    backupDisk,
    databaseDisk: await diskSpace(config.databaseDir),
  });
}

export async function runSchedule(
  config: BackupConfig,
  log: (message: string) => void,
  signal: AbortSignal,
  everyMs = 60_000,
): Promise<void> {
  // Two connections: the heartbeat goes on every minute while a long backup or restore test runs.
  const database = createDatabase(config.databaseUrl, { max: 2 });
  const heartbeat = async () => {
    try {
      await reportStatus(database.db, config);
    } catch (error) {
      log(`Status report failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  await ensureWalArchiveFolder(config).catch((error: unknown) =>
    log(`WAL archive folder: ${error instanceof Error ? error.message : String(error)}`),
  );
  let beating = heartbeat();
  const timer = setInterval(() => {
    beating = beating.then(heartbeat);
  }, everyMs);
  try {
    while (!signal.aborted) {
      try {
        const now = new Date();
        const scheduledMoment = lastScheduledMoment(now, config.time, config.timeZone);
        const past = await repo.history(database.db);
        if (isBackupDue(now, scheduledMoment, past)) {
          const outcome = await runBackup(config, 'scheduled', { restoreTest: isRestoreTestDue(now, past) });
          log(summarize(outcome));
        }
        // Once a week, after that night's dump, a base backup for point-in-time restore (#188).
        const cluster = await repo.systemIdentifier(database.db);
        const baseHistory = await repo.baseHistory(database.db, cluster);
        if (isBaseBackupDue(new Date(), scheduledMoment, baseHistory, await repo.currentTimeline(database.db))) {
          log(summarizeBase(await runBaseBackup(config)));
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
    clearInterval(timer);
    await beating;
    await database.close();
  }
}

/**
 * Before migrations run (deploy/migrate.sh, #155): the migration files not yet applied, and whether they may run.
 * A pharmacy's database is only migrated after a pre-upgrade backup from the last hour (deploy/upgrade.sh makes
 * one), unless `override` is set knowingly.
 */
export async function checkMigrationGate(
  databaseUrl: string,
  migrationsDir: string,
  override: boolean,
): Promise<MigrationGate & { pending: string[] }> {
  const files = (await readdir(migrationsDir)).filter((name) => /\.(c?js|ts)$/.test(name));
  const names = files.map((name) => name.replace(/\.[^.]+$/, '')).sort();
  const database = createDatabase(databaseUrl, { max: 1 });
  try {
    const applied = new Set(await repo.appliedMigrations(database.db));
    const pending = names.filter((name) => !applied.has(name));
    const gate = migrationGate({
      pending,
      holdsPharmacy: pending.length > 0 && (await repo.holdsPharmacy(database.db)),
      lastPreUpgradeAt: pending.length > 0 ? await repo.lastPreUpgradeBackup(database.db) : null,
      now: new Date(),
      override,
    });
    return { ...gate, pending };
  } finally {
    await database.close();
  }
}
