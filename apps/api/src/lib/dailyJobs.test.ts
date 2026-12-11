import { afterEach, describe, expect, it, vi } from 'vitest';
import { startDailyJobs } from './dailyJobs.js';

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
    const stop = startDailyJobs([{ name: 'slow', run: slow }], { info: vi.fn(), error: vi.fn() }, 1000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(slow).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(slow).toHaveBeenCalledTimes(2);
    stop();
  });
});
