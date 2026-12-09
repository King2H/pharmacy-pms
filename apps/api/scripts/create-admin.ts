import { UsernameSchema } from '@pms/shared';
import { z } from 'zod';
import { createDatabase } from '../src/db/database.js';
import { AppError } from '../src/lib/errors.js';
import { createFirstAdministrator } from '../src/modules/users/users.service.js';

// npm run create-admin -- <username> "<Full name>": the installation's first user, after `npm run setup`.
// Prints a one-time password, once; it must be changed at the first sign-in. Runs as the API's user.
const ArgsSchema = z.tuple([UsernameSchema, z.string().trim().min(1, 'Give the full name').max(120)]);

const url = process.env.DATABASE_URL;
const args = ArgsSchema.safeParse(process.argv.slice(2));
if (!url || !args.success) {
  console.error('Usage: npm run create-admin -- <username> "<Full name>"   (DATABASE_URL must be set)');
  for (const issue of args.error?.issues ?? []) console.error(`  ${issue.message}`);
  process.exit(1);
}

const [username, fullName] = args.data;
const database = createDatabase(url, { max: 1 });
try {
  const admin = await createFirstAdministrator(database.db, { username, fullName });
  console.log(`Created ${admin.username} (branches: ${admin.branchCodes.join(', ')}).`);
  console.log('');
  console.log(`  One-time password: ${admin.temporaryPassword}`);
  console.log('');
  console.log('It is shown only now. Sign in with it and choose a new password (at least 12 characters).');
} catch (error) {
  if (error instanceof AppError) {
    console.error(error.message);
    process.exitCode = 1;
  } else throw error;
} finally {
  await database.close();
}
