import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import { ensureAppLogin } from '../db/appRole.js';
import { resolveTestDatabaseUrls } from './testDatabase.js';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));

/** Recreates the test database, migrates it as the owner, and gives the API's user access. */
export default async function setup(): Promise<void> {
  const { ownerUrl, appUrl } = resolveTestDatabaseUrls(process.env);
  const name = new URL(ownerUrl).pathname.slice(1);

  const maintenanceUrl = new URL(ownerUrl);
  maintenanceUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: maintenanceUrl.toString() });
  await admin.connect();
  try {
    // resolveTestDatabaseUrls guarantees the name ends in _test and is a plain identifier.
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  await runner({
    databaseUrl: ownerUrl,
    dir: MIGRATIONS_DIR,
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => {},
  });
  await ensureAppLogin(ownerUrl, appUrl);

  // A scratch table for infrastructure tests (transactions, type parsing); it exists only in the
  // test database and is created by the owner, as a migration would.
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query(`
      CREATE TABLE test_probe (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        label text NOT NULL,
        amount numeric(14, 2),
        on_date date
      )`);
  } finally {
    await owner.end();
  }
}
