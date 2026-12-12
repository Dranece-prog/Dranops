// When the status engine runs a pass: every interval, and at once when asked
// (a session wrote an event). Passes never overlap; requests that arrive during
// a pass are folded into one more pass after it. Pure apart from the timers it
// is given, so it is tested with a fake clock.

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface Scheduler {
  start(): void;
  /** A pass now, or right after the running one. */
  trigger(): void;
  stop(): void;
}

/** Interval between two passes when nothing asks for one sooner. */
export const PASS_INTERVAL_MS = 2000;

export function passScheduler(
  pass: () => Promise<void>,
  timers: Timers,
  intervalMs: number = PASS_INTERVAL_MS,
): Scheduler {
  let handle: unknown;
  let running = false;
  let again = false;
  let stopped = true;
  // Read through a function: a pass in between may have stopped the scheduler.
  const isStopped = (): boolean => stopped;

  const schedule = () => {
    timers.clear(handle);
    handle = timers.set(() => {
      void run();
    }, intervalMs);
  };

  async function run(): Promise<void> {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    timers.clear(handle);
    running = true;
    try {
      await pass();
    } catch {
      // The pass reports its own failures; the schedule goes on.
    } finally {
      running = false;
    }
    if (isStopped()) return;
    if (again) {
      again = false;
      await run();
      return;
    }
    schedule();
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      void run();
    },
    trigger() {
      void run();
    },
    stop() {
      stopped = true;
      timers.clear(handle);
    },
  };
}
