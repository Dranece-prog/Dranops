import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { passScheduler, type Timers } from './scheduler.js';

const timers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout> | undefined);
  },
};

describe('passScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs a pass at once, then every interval', async () => {
    const pass = vi.fn(() => Promise.resolve());
    const scheduler = passScheduler(pass, timers, 2000);
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(pass).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(pass).toHaveBeenCalledTimes(2);
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pass).toHaveBeenCalledTimes(2);
  });

  it('runs at once when triggered, and restarts the interval from there', async () => {
    const pass = vi.fn(() => Promise.resolve());
    const scheduler = passScheduler(pass, timers, 2000);
    scheduler.start();
    await vi.advanceTimersByTimeAsync(500);
    scheduler.trigger();
    await vi.advanceTimersByTimeAsync(0);
    expect(pass).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(pass).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(pass).toHaveBeenCalledTimes(3);
    scheduler.stop();
  });

  it('never overlaps passes: a burst of triggers during one gives one more pass', async () => {
    let running = 0;
    let most = 0;
    const pass = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 300));
      running -= 1;
    });
    const scheduler = passScheduler(pass, timers, 2000);
    scheduler.start();
    for (let i = 0; i < 10; i += 1) scheduler.trigger();
    await vi.advanceTimersByTimeAsync(700);
    expect(pass).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    scheduler.stop();
  });

  it('keeps going after a pass that fails', async () => {
    const pass = vi.fn(() => Promise.reject(new Error('unreadable')));
    const scheduler = passScheduler(pass, timers, 2000);
    scheduler.start();
    await vi.advanceTimersByTimeAsync(4000);
    expect(pass).toHaveBeenCalledTimes(3);
    scheduler.stop();
  });
});
