import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SetupRequestSchema } from '@pms/shared';
import { createDatabase } from '../src/db/database.js';
import { AppError } from '../src/lib/errors.js';
import { setupInstallation } from '../src/modules/organization/organization.service.js';

// npm run setup -- <file.json>: sets up a fresh installation (organization, first branch, default locations)
// from a JSON file shaped like docs/setup.example.json. Runs as the API's user (DATABASE_URL), once.
const [file] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error('Usage: npm run setup -- <setup.json>   (DATABASE_URL must be set: see docs/development.md)');
  process.exit(1);
}

// npm runs workspace scripts in apps/api; read the path from where the command was typed.
const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
let json: unknown;
try {
  json = JSON.parse(await readFile(path, 'utf8'));
} catch (error) {
  console.error(`Cannot read ${file}: ${(error as Error).message}`);
  process.exit(1);
}
const parsed = SetupRequestSchema.safeParse(json);
if (!parsed.success) {
  console.error(`${file} is not valid:`);
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  process.exit(1);
}

const database = createDatabase(url, { max: 1 });
try {
  const result = await setupInstallation(database.db, parsed.data);
  console.log(`Set up: branch ${result.branch.code}, locations ${result.locations.map((l) => l.nameEn).join(', ')}.`);
} catch (error) {
  if (error instanceof AppError) {
    console.error(error.message);
    process.exitCode = 1;
  } else throw error;
} finally {
  await database.close();
}
