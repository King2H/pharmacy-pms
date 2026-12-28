/**
 * The database passwords printed in deploy/.env.example (#184). Anyone who has read the repository knows them, so
 * a server must never run with them: the API and the migrate step refuse to start on either one.
 */
export const EXAMPLE_DATABASE_PASSWORDS: readonly string[] = ['change-me-owner', 'change-me-api'];

/** Whether a postgres:// connection address carries one of the example passwords. Never returns the password. */
export function usesExamplePassword(connectionUrl: string): boolean {
  let password: string;
  try {
    password = decodeURIComponent(new URL(connectionUrl).password);
  } catch {
    return false;
  }
  return EXAMPLE_DATABASE_PASSWORDS.includes(password);
}

export const EXAMPLE_PASSWORD_MESSAGE =
  'uses an example password from deploy/.env.example; set a new one in deploy/.env (openssl rand -hex 24)';
