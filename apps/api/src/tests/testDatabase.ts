/**
 * Where `npm test` runs: its own database, never the development one. By default the development
 * database's name plus "_test"; TEST_DATABASE_URL overrides it. The owner creates and migrates it; the
 * tests work as the API's user.
 */
export interface TestDatabaseUrls {
  /** The API's user, on the test database. */
  appUrl: string;
  /** The owner, on the test database. */
  ownerUrl: string;
}

type Env = Record<string, string | undefined>;

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export function resolveTestDatabaseUrls(env: Env): TestDatabaseUrls {
  const { DATABASE_URL, MIGRATION_DATABASE_URL, TEST_DATABASE_URL } = env;
  if (!DATABASE_URL || !MIGRATION_DATABASE_URL) {
    throw new Error(
      'npm test needs DATABASE_URL and MIGRATION_DATABASE_URL (in .env or the environment): see docs/development.md',
    );
  }
  const name = TEST_DATABASE_URL ? databaseName(TEST_DATABASE_URL) : `${databaseName(DATABASE_URL)}_test`;
  if (!name.endsWith('_test')) {
    throw new Error(
      `The test database is dropped and recreated on every run, so its name must end in "_test": "${name}"`,
    );
  }
  return {
    appUrl: withDatabase(TEST_DATABASE_URL ?? DATABASE_URL, name),
    ownerUrl: withDatabase(MIGRATION_DATABASE_URL, name),
  };
}
