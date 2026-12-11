import type { Logger } from 'pino';

/** A job that does its work at most once per business date, however often it is started (it checks itself). */
export interface DailyJob {
  name: string;
  run: (now: Date) => Promise<unknown>;
}

export const DAILY_JOB_INTERVAL_MS = 15 * 60_000;

/**
 * Starts the daily jobs now (catching up a day missed while the server was off) and then every `everyMs`, so each
 * runs shortly after midnight at its branch. A failing job is logged and tried again at the next tick; ticks never
 * overlap. Returns a function that stops the timer.
 */
export function startDailyJobs(
  jobs: readonly DailyJob[],
  log: Pick<Logger, 'info' | 'error'>,
  everyMs = DAILY_JOB_INTERVAL_MS,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const job of jobs) {
        try {
          const result = await job.run(new Date());
          log.info({ job: job.name, result }, 'daily job ran');
        } catch (error) {
          log.error({ err: error, job: job.name }, 'daily job failed');
        }
      }
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
