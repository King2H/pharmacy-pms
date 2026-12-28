import { readFile } from 'node:fs/promises';
import { createDatabase } from '../src/db/database.js';
import {
  BACKUP_KINDS,
  parseBackupTime,
  parseKeepBase,
  parseRecoveryTarget,
  parseRetention,
  pruneBaseBackups,
  recoverToPoint,
  recentBaseRuns,
  recentRuns,
  restoreBackup,
  rotate,
  runBackup,
  runBaseBackup,
  runSchedule,
  summarize,
  summarizeBase,
  systemIdentifier,
  type BackupConfig,
  type BackupKind,
} from '../src/modules/backup/index.js';

// The backup service's commands (#151, docs/backup.md). The `backup` container runs `schedule`; the others are run by
// hand: `docker compose run --rm backup run`. Runs as the database owner (MIGRATION_DATABASE_URL).
//
//   schedule                          the nightly backup, catching up a missed one; a restore test once a week;
//                                     a base backup for point-in-time restore once a week (#188)
//   run [--kind manual|pre_upgrade] [--restore-test]   one backup now; exits 1 if it failed
//   base                              one base backup now (#188); exits 1 if it failed
//   status                            the last 20 backups and the last 5 base backups
//   rotate                            delete the copies, base backups and WAL the retention no longer keeps
//   restore <file> --private-key <path> [--passphrase-file <path>] [--replace [--confirm-replace]]
//                                     restore a backup into the database and verify it (docs/restore.md)
//   recover --to <time|latest> --private-key <path> [--from <dir>] [--passphrase-file <path>]
//           [--replace [--confirm-replace]]
//                                     point-in-time restore from a base backup and the archived WAL, with the
//                                     postgres service stopped (#188, docs/restore.md); the `recover` service runs it

function config(): BackupConfig {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL;
  if (!databaseUrl) throw new Error('MIGRATION_DATABASE_URL must be set (the database owner)');
  return {
    databaseUrl,
    backupDir: process.env.BACKUP_DIR ?? '/backups',
    publicKeyFile: process.env.BACKUP_PUBLIC_KEY ?? '/backup-key/public-key.asc',
    time: parseBackupTime(process.env.BACKUP_TIME ?? '01:30'),
    timeZone: process.env.BACKUP_TIME_ZONE ?? 'Africa/Addis_Ababa',
    configDir: process.env.BACKUP_CONFIG_DIR ?? '/config',
    databaseDir: process.env.BACKUP_DATABASE_DIR ?? '/database',
    retention: parseRetention({
      daily: process.env.BACKUP_KEEP_DAILY,
      weekly: process.env.BACKUP_KEEP_WEEKLY,
      monthly: process.env.BACKUP_KEEP_MONTHLY,
    }),
    keepBase: parseKeepBase(process.env.BACKUP_KEEP_BASE),
    // PostgreSQL's own user (the same in this image as in the database's), which writes the WAL archive.
    walOwner: process.env.BACKUP_WAL_OWNER ?? 'postgres',
  };
}

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

function option(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Asks on the terminal; `hidden` input (a passphrase) is not echoed. Refuses without a terminal. */
async function ask(question: string, hidden: boolean): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY)
    throw new Error('No terminal to ask on: run with `docker compose run` (not -T), or pass --passphrase-file.');
  process.stdout.write(question);
  input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  return new Promise<string>((resolve, reject) => {
    let answer = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          resolve(answer);
          return;
        }
        if (ch === '\u0003') {
          input.setRawMode(false);
          reject(new Error('Cancelled; nothing was changed.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') answer = answer.slice(0, -1);
        else {
          answer += ch;
          if (!hidden) process.stdout.write(ch);
        }
      }
    };
    input.on('data', onData);
  });
}
const [command = 'status', ...args] = process.argv.slice(2);

try {
  const settings = config();
  if (command === 'schedule') {
    const stop = new AbortController();
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => stop.abort());
    log(
      `Backup service started: nightly at ${process.env.BACKUP_TIME ?? '01:30'} ${settings.timeZone}, into ${settings.backupDir}.`,
    );
    await runSchedule(settings, log, stop.signal);
  } else if (command === 'run') {
    const kindIndex = args.indexOf('--kind');
    const kind = (kindIndex >= 0 ? args[kindIndex + 1] : 'manual') as BackupKind;
    if (!BACKUP_KINDS.includes(kind)) throw new Error(`--kind must be one of ${BACKUP_KINDS.join(', ')}`);
    const outcome = await runBackup(settings, kind, { restoreTest: args.includes('--restore-test') });
    const line = summarize(outcome);
    if (outcome.ok) console.log(line);
    else {
      console.error(line);
      process.exitCode = 1;
    }
  } else if (command === 'base') {
    const outcome = await runBaseBackup(settings);
    const line = summarizeBase(outcome);
    if (outcome.ok) console.log(line);
    else {
      console.error(line);
      process.exitCode = 1;
    }
  } else if (command === 'status') {
    const database = createDatabase(settings.databaseUrl, { max: 1 });
    try {
      const runs = await recentRuns(database.db, 20);
      if (runs.length === 0) console.log('No backup has been made yet.');
      for (const r of runs) {
        const detail = r.status === 'succeeded' ? `${r.file_name} (${r.verification})` : (r.error ?? '');
        console.log(`${r.started_at.toISOString()}  ${r.kind.padEnd(11)}  ${r.status.padEnd(9)}  ${detail}`);
      }
      const bases = await recentBaseRuns(database.db, 5);
      if (bases.length > 0) console.log('Base backups (point-in-time restore):');
      for (const r of bases) {
        const detail = r.status === 'succeeded' ? `${r.file_name}` : (r.error ?? '');
        console.log(`${r.started_at.toISOString()}  ${'base'.padEnd(11)}  ${r.status.padEnd(9)}  ${detail}`);
      }
    } finally {
      await database.close();
    }
  } else if (command === 'rotate') {
    const deleted = await rotate(settings);
    console.log(deleted.length === 0 ? 'Nothing to remove.' : `Removed: ${deleted.join(', ')}`);
    const database = createDatabase(settings.databaseUrl, { max: 1 });
    try {
      const pruned = await pruneBaseBackups(settings, await systemIdentifier(database.db));
      console.log(
        `Base backups removed: ${pruned.baseBackups.length}; WAL files removed: ${pruned.walFiles}; ` +
          `old cluster folders removed: ${pruned.walFolders.length}.`,
      );
    } finally {
      await database.close();
    }
  } else if (command === 'restore') {
    const file = args.find(
      (a, i) => !a.startsWith('--') && !['--private-key', '--passphrase-file'].includes(args[i - 1] ?? ''),
    );
    const privateKeyFile = option('--private-key');
    if (!file || !privateKeyFile) {
      throw new Error('Usage: restore <file> --private-key <path> [--passphrase-file <path>] [--replace]');
    }
    const replace = args.includes('--replace');
    // --confirm-replace: the caller has already asked the person (deploy/rollback.sh), or no one is there (CI).
    if (replace && !args.includes('--confirm-replace')) {
      const typed = await ask(
        'This REPLACES all data in the database with the backup. Type REPLACE to continue: ',
        false,
      );
      if (typed.trim() !== 'REPLACE') throw new Error('Not confirmed; nothing was changed.');
    }
    const passphraseFile = option('--passphrase-file');
    const passphrase = passphraseFile
      ? (await readFile(passphraseFile, 'utf8')).replace(/\r?\n$/, '')
      : await ask('Passphrase of the private key: ', true);
    log(`Restoring ${file}…`);
    const outcome = await restoreBackup(settings, { file, privateKeyFile, passphrase, replace });
    console.log(JSON.stringify(outcome.checks));
    if (outcome.checks.ok) {
      log('Restore complete: audit chain intact, stock ledger sound, attachments intact. Next steps: docs/restore.md.');
    } else {
      console.error(
        'Restored, but the copy FAILED its checks (above). Do not open the pharmacy on it; see docs/restore.md.',
      );
      process.exitCode = 1;
    }
  } else if (command === 'recover') {
    const to = option('--to');
    const privateKeyFile = option('--private-key');
    if (!to || !privateKeyFile) {
      throw new Error(
        'Usage: recover --to <time|latest> --private-key <path> [--from <dir>] [--passphrase-file <path>] [--replace]',
      );
    }
    const target = parseRecoveryTarget(to, new Date());
    const dataDir = process.env.PGDATA;
    if (!dataDir) throw new Error('PGDATA is not set: run this with the `recover` service (docs/restore.md).');
    const replace = args.includes('--replace');
    if (replace && !args.includes('--confirm-replace')) {
      const typed = await ask(
        'This REPLACES the database with the restored one (the current one is moved aside). Type REPLACE to continue: ',
        false,
      );
      if (typed.trim() !== 'REPLACE') throw new Error('Not confirmed; nothing was changed.');
    }
    const passphraseFile = option('--passphrase-file');
    const passphrase = passphraseFile
      ? (await readFile(passphraseFile, 'utf8')).replace(/\r?\n$/, '')
      : await ask('Passphrase of the private key: ', true);
    log(`Restoring to ${target === 'latest' ? 'the end of the archived WAL' : target.toISOString()}…`);
    const outcome = await recoverToPoint(settings, {
      target,
      from: option('--from') ?? settings.backupDir,
      dataDir,
      osUser: settings.walOwner,
      privateKeyFile,
      passphrase,
      replace,
      log,
    });
    console.log(JSON.stringify(outcome.checks));
    const at = outcome.lastTransactionAt?.toISOString() ?? 'none replayed';
    const summary =
      `from ${outcome.baseBackup} and ${outcome.walFiles} WAL file(s) in ${outcome.seconds} s; ` +
      `last transaction ${at}; now on timeline ${outcome.timeline}`;
    if (outcome.checks.ok) {
      log(`Recovery complete ${summary}: audit chain intact, stock ledger sound, attachments intact.`);
      log('Next steps: docs/restore.md, "Bring it up to date and start".');
    } else {
      console.error(
        `Recovered ${summary}, but the copy FAILED its checks (above). Do not open the pharmacy on it; see docs/restore.md.`,
      );
      process.exitCode = 1;
    }
  } else {
    throw new Error(`Unknown command "${command}": use schedule, run, base, status, rotate, restore or recover`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
