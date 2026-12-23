import { afterEach, describe, expect, it, vi } from 'vitest';
import { startDailyJobs, type JobRecorder } from './dailyJobs.js';

const recorder = (): JobRecorder & { started: ReturnType<typeof vi.fn>; ended: ReturnType<typeof vi.fn> } => ({
  started: vi.fn().mockResolvedValue(undefined),
  ended: vi.fn().mockResolvedValue(undefined),
});

afterEach(() => {
  vi.useRealTimers();
});

describe('daily jobs', () => {
  it('runs every job at start and at each tick, logging a failure without stopping the others', async () => {
    vi.useFakeTimers();
    const log = { info: vi.fn(), error: vi.fn() };
    const failing = vi.fn().mockRejectedValue(new Error('database down'));
    const working = vi.fn().mockResolvedValue(['done']);
    const stop = startDailyJobs(
      [
        { name: 'failing', run: failing },
        { name: 'working', run: working },
      ],
      log,
      recorder(),
      1000,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(working).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ job: 'failing' }), 'daily job failed');
    expect(log.info).toHaveBeenCalledWith({ job: 'working', result: ['done'] }, 'daily job ran');

    await vi.advanceTimersByTimeAsync(1000);
    expect(working).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(working).toHaveBeenCalledTimes(2);
  });

  it('never starts a tick while the last one is still running', async () => {
    vi.useFakeTimers();
    let finish: () => void = () => undefined;
    const slow = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const stop = startDailyJobs([{ name: 'slow', run: slow }], { info: vi.fn(), error: vi.fn() }, recorder(), 1000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(slow).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(slow).toHaveBeenCalledTimes(2);
    stop();
  });

  it('records each run’s start and end, with the error of a failure (#155)', async () => {
    vi.useFakeTimers();
    const record = recorder();
    const stop = startDailyJobs(
      [
        { name: 'failing', run: vi.fn().mockRejectedValue(new Error('database down')) },
        { name: 'working', run: vi.fn().mockResolvedValue(1) },
      ],
      { info: vi.fn(), error: vi.fn() },
      record,
      1000,
    );
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(record.started.mock.calls.map((call) => call[0])).toEqual(['failing', 'working']);
    expect(record.ended).toHaveBeenCalledWith('failing', expect.any(Date), 'database down');
    expect(record.ended).toHaveBeenCalledWith('working', expect.any(Date), null);
  });

  it('logs a recorder that fails and still runs the job', async () => {
    vi.useFakeTimers();
    const log = { info: vi.fn(), error: vi.fn() };
    const job = vi.fn().mockResolvedValue(1);
    const broken = {
      started: vi.fn().mockRejectedValue(new Error('no db')),
      ended: vi.fn().mockResolvedValue(undefined),
    };
    const stop = startDailyJobs([{ name: 'job', run: job }], log, broken, 1000);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(job).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ job: 'job' }), 'daily job status not recorded');
  });
});
