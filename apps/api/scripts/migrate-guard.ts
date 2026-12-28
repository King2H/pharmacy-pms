import { EXAMPLE_PASSWORD_MESSAGE, usesExamplePassword } from '../src/lib/examplePasswords.js';
import { checkMigrationGate } from '../src/modules/backup/index.js';

// Run by deploy/migrate.sh before node-pg-migrate (#155, CA-02): new migrations run on a pharmacy's database only
// after a pre-upgrade backup from the last hour, which deploy/upgrade.sh makes. Exits 1, changing nothing, if not.
//   node dist/migrate-guard.mjs <migrations dir>
const databaseUrl = process.env.MIGRATION_DATABASE_URL;
const migrationsDir = process.argv[2];
if (!databaseUrl || !migrationsDir) {
  console.error('Usage: MIGRATION_DATABASE_URL=… migrate-guard <migrations dir>');
  process.exit(1);
}
// Before anything else (#184): app-role would otherwise create the API's database user with an example password.
const examples = (['MIGRATION_DATABASE_URL', 'DATABASE_URL'] as const).filter((name) => {
  const url = process.env[name];
  return url !== undefined && usesExamplePassword(url);
});
if (examples.length > 0) {
  console.error(examples.map((name) => `Not migrating: ${name} ${EXAMPLE_PASSWORD_MESSAGE}.`).join('\n'));
  process.exit(1);
}
const override = process.env.MIGRATE_WITHOUT_BACKUP === 'yes';
const gate = await checkMigrationGate(databaseUrl, migrationsDir, override);
const list = gate.pending.join(', ');
if (!gate.allowed) {
  console.error(
    [
      `Not migrating: ${gate.pending.length} new migration(s) (${list}) and no successful pre-upgrade backup from the last hour.`,
      'Upgrade with deploy/upgrade.sh, which makes and checks that backup first (docs/upgrade.md).',
      'Or make one now: docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --kind pre_upgrade',
    ].join('\n'),
  );
  process.exit(1);
}
if (gate.reason === 'override') {
  console.warn(`MIGRATE_WITHOUT_BACKUP=yes: migrating (${list}) WITHOUT a recent pre-upgrade backup.`);
} else if (gate.reason === 'recent_backup') {
  console.log(`A pre-upgrade backup from the last hour exists: migrating (${list}).`);
}
