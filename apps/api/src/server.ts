import { createApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { createDatabase } from './db/database.js';
import { assertLeastPrivilege } from './db/privileges.js';
import { startDailyJobs } from './lib/dailyJobs.js';
import { createLogger, logDestination } from './lib/log.js';
import { checkLowStock, quarantineExpiredStock } from './modules/inventory/index.js';
import { jobRecorder } from './modules/system/index.js';

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}

const logOptions = { level: config.LOG_LEVEL, dir: config.LOG_DIR, keepDays: config.LOG_KEEP_DAYS };
const log = createLogger(logOptions, await logDestination(logOptions));
const database = createDatabase(config.DATABASE_URL);
try {
  await assertLeastPrivilege(database.db);
} catch (error) {
  log.fatal({ err: error }, 'database check failed');
  console.error(error instanceof Error ? error.message : error);
  await database.close();
  process.exit(1);
}

const auth = {
  idleTimeoutMinutes: config.SESSION_IDLE_TIMEOUT_MINUTES,
  absoluteTimeoutHours: config.SESSION_ABSOLUTE_TIMEOUT_HOURS,
  cookieSecure: config.SESSION_COOKIE_SECURE,
  twoStepKey: config.MFA_KEY,
};
const app = createApp({ db: database.db, log, auth, webDir: config.WEB_DIR, trustProxy: config.TRUST_PROXY });
const server = app.listen(config.PORT, () => {
  log.info({ port: config.PORT }, 'API listening');
});

// Background work (#67, #83): the daily expiry run and low-stock check, at start-up and then through the day.
const stopJobs = startDailyJobs(
  [
    { name: 'expiry-quarantine', run: (now) => quarantineExpiredStock(database.db, now) },
    { name: 'low-stock', run: (now) => checkLowStock(database.db, now) },
  ],
  log,
  jobRecorder(database.db),
);

// Docker and systemd stop the service with SIGTERM: finish open requests, close the pool, then exit.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log.info({ signal }, 'stopping');
    stopJobs();
    server.close(() => void database.close().then(() => process.exit(0)));
  });
}
