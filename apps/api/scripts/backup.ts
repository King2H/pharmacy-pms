import { createDatabase } from '../src/db/database.js';
import {
  BACKUP_KINDS,
  parseBackupTime,
  parseRetention,
  recentRuns,
  rotate,
  runBackup,
  runSchedule,
  summarize,
  type BackupConfig,
  type BackupKind,
} from '../src/modules/backup/index.js';

// The backup service's commands (#151, docs/backup.md). The `backup` container runs `schedule`; the others are run by
// hand: `docker compose run --rm backup run`. Runs as the database owner (MIGRATION_DATABASE_URL).
//
//   schedule                          the nightly backup, catching up a missed one; a restore test once a week
//   run [--kind manual|pre_upgrade] [--restore-test]   one backup now; exits 1 if it failed
//   status                            the last 20 backups
//   rotate                            delete the copies the retention no longer keeps

function config(): BackupConfig {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL;
  if (!databaseUrl) throw new Error('MIGRATION_DATABASE_URL must be set (the database owner)');
  return {
    databaseUrl,
    backupDir: process.env.BACKUP_DIR ?? '/backups',
    publicKeyFile: process.env.BACKUP_PUBLIC_KEY ?? '/backup-key/public-key.asc',
    time: parseBackupTime(process.env.BACKUP_TIME ?? '01:30'),
    timeZone: process.env.BACKUP_TIME_ZONE ?? 'Africa/Addis_Ababa',
    retention: parseRetention({
      daily: process.env.BACKUP_KEEP_DAILY,
      weekly: process.env.BACKUP_KEEP_WEEKLY,
      monthly: process.env.BACKUP_KEEP_MONTHLY,
    }),
  };
}

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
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
  } else if (command === 'status') {
    const database = createDatabase(settings.databaseUrl, { max: 1 });
    try {
      const runs = await recentRuns(database.db, 20);
      if (runs.length === 0) console.log('No backup has been made yet.');
      for (const r of runs) {
        const detail = r.status === 'succeeded' ? `${r.file_name} (${r.verification})` : (r.error ?? '');
        console.log(`${r.started_at.toISOString()}  ${r.kind.padEnd(11)}  ${r.status.padEnd(9)}  ${detail}`);
      }
    } finally {
      await database.close();
    }
  } else if (command === 'rotate') {
    const deleted = await rotate(settings);
    console.log(deleted.length === 0 ? 'Nothing to remove.' : `Removed: ${deleted.join(', ')}`);
  } else {
    throw new Error(`Unknown command "${command}": use schedule, run, status or rotate`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
