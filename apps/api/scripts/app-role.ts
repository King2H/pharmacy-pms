import { ensureAppLogin } from '../src/db/appRole.js';

// npm run db:app-role: creates or updates the API's database user (DATABASE_URL) as a member of pms_app,
// using the owner's connection (MIGRATION_DATABASE_URL). Run after `npm run migrate`.
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
const appUrl = process.env.DATABASE_URL;
if (!ownerUrl || !appUrl) {
  console.error('Set DATABASE_URL (the API user) and MIGRATION_DATABASE_URL (the owner): see docs/development.md');
  process.exit(1);
}
const user = await ensureAppLogin(ownerUrl, appUrl);
console.log(`Database user "${user}" works as pms_app.`);
