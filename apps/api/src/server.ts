import { createApp } from './app.js';
import { createDatabase } from './db/database.js';
import { assertLeastPrivilege } from './db/privileges.js';

// Full configuration validation comes with the API foundation (#16).
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set: see docs/development.md');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);

const database = createDatabase(databaseUrl);
try {
  await assertLeastPrivilege(database.db);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  await database.close();
  process.exit(1);
}

const server = createApp().listen(port, () => {
  console.log(`API listening on port ${port}`);
});

// Docker and systemd stop the service with SIGTERM: finish open requests, close the pool, then exit.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => server.close(() => void database.close().then(() => process.exit(0))));
}
