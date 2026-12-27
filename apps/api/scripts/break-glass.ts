import { UsernameSchema } from '@pms/shared';
import { z } from 'zod';
import { createDatabase } from '../src/db/database.js';
import { AppError } from '../src/lib/errors.js';
import { breakGlass } from '../src/modules/users/index.js';

// npm run break-glass -- <username>: when no administrator can sign in (lost phone and recovery codes, forgotten
// password; #170, S-14). Gives the administrator a one-time password, clears the lockout and removes their two-step
// sign-in, which they set up again at the next sign-in. Audited (user.break_glass). Runs at the server console, as
// the API's user: follow the sealed-envelope procedure in docs/two-step-sign-in.md.
const url = process.env.DATABASE_URL;
const args = z.tuple([UsernameSchema]).safeParse(process.argv.slice(2));
if (!url || !args.success) {
  console.error('Usage: npm run break-glass -- <username>   (DATABASE_URL must be set)');
  for (const issue of args.error?.issues ?? []) console.error(`  ${issue.message}`);
  process.exit(1);
}

const database = createDatabase(url, { max: 1 });
try {
  const result = await breakGlass(database.db, args.data[0]);
  console.log(`Break-glass for ${result.username}: recorded in the audit trail.`);
  console.log('');
  console.log(`  One-time password: ${result.temporaryPassword}`);
  console.log('');
  console.log('It is shown only now. Sign in with it, choose a new password and set up two-step sign-in again.');
} catch (error) {
  if (error instanceof AppError) {
    console.error(error.message);
    process.exitCode = 1;
  } else throw error;
} finally {
  await database.close();
}
