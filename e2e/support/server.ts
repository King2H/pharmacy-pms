import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const envFile = process.env.E2E_ENV_FILE ?? join(root, 'deploy', '.env');

/** Runs a command in the API container, as an installer does on the server (`docker compose exec api …`). */
export function runInApi(command: string[], input?: string): string {
  return execFileSync(
    'docker',
    ['compose', '-f', join(root, 'deploy', 'compose.yml'), '--env-file', envFile, 'exec', '-T', 'api', ...command],
    { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

/** The documented first steps on a new server: set up the pharmacy, then create the first administrator. */
export function installPharmacy(): { username: string; oneTimePassword: string } {
  const setupFile = readFileSync(join(root, 'docs', 'setup.example.json'), 'utf8');
  runInApi(['sh', '-c', 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json'], setupFile);
  const output = runInApi(['node', 'api/dist/create-admin.mjs', 'admin', 'First Administrator']);
  const oneTimePassword = /One-time password: (\S+)/.exec(output)?.[1];
  if (!oneTimePassword) throw new Error(`create-admin printed no one-time password:\n${output}`);
  return { username: 'admin', oneTimePassword };
}
