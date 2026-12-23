import type { Logger } from 'pino';

/** A job that does its work at most once per business date, however often it is started (it checks itself). */
export interface DailyJob {
  name: string;
  run: (now: Date) => Promise<unknown>;
}

export const DAILY_JOB_INTERVAL_MS = 15 * 60_000;

/** Where each run is recorded for the status page (#155). A recorder that fails is logged, never fatal to a job. */
export interface JobRecorder {
  started: (name: string, at: Date) => Promise<void>;
  ended: (name: string, at: Date, error: string | null) => Promise<void>;
}

/**
 * Starts the daily jobs now (catching up a day missed while the server was off) and then every `everyMs`, so each
 * runs shortly after midnight at its branch. A failing job is logged and tried again at the next tick; ticks never
 * overlap. Each run's start and end go to `recorder`. Returns a function that stops the timer.
 */
export function startDailyJobs(
  jobs: readonly DailyJob[],
  log: Pick<Logger, 'info' | 'error'>,
  recorder: JobRecorder,
  everyMs = DAILY_JOB_INTERVAL_MS,
): () => void {
  let running = false;
  const record = async (write: () => Promise<void>, job: string) => {
    try {
      await write();
    } catch (error) {
      log.error({ err: error, job }, 'daily job status not recorded');
    }
  };
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const job of jobs) {
        const startedAt = new Date();
        await record(() => recorder.started(job.name, startedAt), job.name);
        try {
          const result = await job.run(startedAt);
          log.info({ job: job.name, result }, 'daily job ran');
          await record(() => recorder.ended(job.name, new Date(), null), job.name);
        } catch (error) {
          log.error({ err: error, job: job.name }, 'daily job failed');
          const message = error instanceof Error ? error.message : String(error);
          await record(() => recorder.ended(job.name, new Date(), message), job.name);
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
