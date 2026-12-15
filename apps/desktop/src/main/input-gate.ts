// The single way into a session's terminal: what is written before the agent
// shows its prompt is held, then sent once it does. If the prompt does not come
// in time, the held text is dropped and the user is told, rather than typing
// blindly into whatever runs. An interruption (Ctrl+C) always goes through.

import type { Timers } from './scheduler.js';

export const READY_TIMEOUT_MS = 60_000;

const INTERRUPT = '\x03';
/** Ctrl+U, which clears the line typed. */
const CLEAR_LINE = '\x15';
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
/** What a terminal sends that types nothing: reports, arrows, function keys. */
// eslint-disable-next-line no-control-regex
const ESCAPE_SEQUENCE = /\x1b(?:\[[0-9;?<]*[ -/]*[@-~]|O.|.)?/g;

/**
 * Whether the user has typed something into a prompt and not sent it, given
 * what they typed before and what the terminal sends now. A line typed for
 * them then would be added to theirs. Pasted text keeps its line ends, which
 * send nothing.
 */
export function unsentInput(before: boolean, data: string): boolean {
  let unsent = before;
  let rest = data;
  while (rest !== '') {
    const start = rest.indexOf(PASTE_START);
    const typed = start < 0 ? rest : rest.slice(0, start);
    for (const char of typed.replace(ESCAPE_SEQUENCE, '')) {
      if (char === '\r' || char === '\n' || char === INTERRUPT || char === CLEAR_LINE) {
        unsent = false;
      } else if (char >= ' ' && char !== '\x7f') {
        unsent = true;
      }
    }
    if (start < 0) break;
    const end = rest.indexOf(PASTE_END, start);
    const pasted = rest.slice(start + PASTE_START.length, end < 0 ? undefined : end);
    if (pasted !== '') unsent = true;
    rest = end < 0 ? '' : rest.slice(end + PASTE_END.length);
  }
  return unsent;
}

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
