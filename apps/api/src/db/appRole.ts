import pg from 'pg';
import { APP_ROLE } from './privileges.js';

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Creates or updates the API's login user (the user in `appUrl`) as a member of `pms_app`, with no other
 * powers, using the owner's connection. Run after migrations: `pms_app` is created by 0001_baseline.
 * Returns the user name.
 */
export async function ensureAppLogin(ownerUrl: string, appUrl: string): Promise<string> {
  const url = new URL(appUrl);
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  if (!ROLE_NAME.test(user)) {
    throw new Error(`DATABASE_URL user "${user}" must be lowercase letters, digits and underscores`);
  }
  if (user === APP_ROLE) {
    throw new Error(`DATABASE_URL must name a login user, not the group role ${APP_ROLE} itself`);
  }
  if (!password) throw new Error('DATABASE_URL must include a password for the API user');

  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const exists = (await owner.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user])).rowCount === 1;
    const attributes =
      'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT ' +
      `PASSWORD ${owner.escapeLiteral(password)}`;
    // The name is checked against ROLE_NAME above; identifiers cannot be bound as parameters.
    await owner.query(`${exists ? 'ALTER' : 'CREATE'} ROLE "${user}" WITH ${attributes}`);
    await owner.query(`GRANT ${APP_ROLE} TO "${user}"`);
  } finally {
    await owner.end();
  }
  return user;
}
