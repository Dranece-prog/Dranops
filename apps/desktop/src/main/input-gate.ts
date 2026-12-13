// The single way into a session's terminal: what is written before the agent
// shows its prompt is held, then sent once it does. If the prompt does not come
// in time, the held text is dropped and the user is told, rather than typing
// blindly into whatever runs. An interruption (Ctrl+C) always goes through.

import type { Timers } from './scheduler.js';

export const READY_TIMEOUT_MS = 60_000;

const INTERRUPT = '\x03';

export class InputGate {
  private isReady = false;
  private held = '';
  private timer: unknown;

  constructor(
    private readonly deps: {
      readonly send: (data: string) => void;
      /** Told the seconds waited; the window says it in the user's language. */
      readonly failed: (seconds: number) => void;
      readonly timers: Timers;
    },
  ) {}

  write(data: string): void {
    if (this.isReady) {
      this.deps.send(data);
      return;
    }
    if (data.includes(INTERRUPT)) {
      this.drop();
      this.deps.send(INTERRUPT);
      return;
    }
    this.held += data;
    this.timer ??= this.deps.timers.set(() => {
      this.timer = undefined;
      if (this.held === '') return;
      this.held = '';
      this.deps.failed(READY_TIMEOUT_MS / 1000);
    }, READY_TIMEOUT_MS);
  }

  /** The agent shows its prompt: what was held goes now, the rest as typed. */
  ready(): void {
    if (this.isReady) return;
    this.isReady = true;
    const held = this.held;
    this.drop();
    if (held !== '') this.deps.send(held);
  }

  private drop(): void {
    this.held = '';
    this.deps.timers.clear(this.timer);
    this.timer = undefined;
  }
}
