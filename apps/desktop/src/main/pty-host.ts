// The pseudo-terminals of the app: started, written to, resized and stopped on
// request, their output batched, numbered and kept for a replay. Runs in a
// utility process of its own (see pty-process.ts); the pseudo-terminal itself
// and the timers are given, so this logic is tested without either.

import { OutputBuffer } from './output-buffer.js';
import type { Timers } from './scheduler.js';

/** What the host needs of a pseudo-terminal (node-pty's IPty, in short). */
export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (event: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/** A program to run in a pseudo-terminal. Decided by the main process only. */
export interface TerminalSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly cols: number;
  readonly rows: number;
  /** Shown before the program's own output: what a reopened shell printed last time. */
  readonly intro?: string;
}

export type HostEvent =
  | { readonly type: 'data'; readonly id: string; readonly data: string; readonly seq: number }
  | { readonly type: 'exit'; readonly id: string; readonly code: number };

export interface Replay {
  readonly text: string;
  /** The number of the last batch the text holds: later batches come as events. */
  readonly seq: number;
  readonly exitCode?: number;
}

/** Output sent at most this often per terminal: one message per frame, not per write. */
export const FLUSH_MS = 8;
/** Characters kept per terminal for a replay. */
export const BUFFER_CHARS = 2_000_000;

interface Running {
  readonly pty: PtyProcess;
  readonly buffer: OutputBuffer;
  pending: string;
  seq: number;
  cols: number;
  rows: number;
  exitCode?: number;
}

export function ptyHost(deps: {
  readonly spawn: (spec: TerminalSpec) => PtyProcess;
  readonly emit: (event: HostEvent) => void;
  readonly timers: Timers;
  readonly bufferChars?: number;
}) {
  const terminals = new Map<string, Running>();
  let timer: unknown;

  function flushOne(id: string, t: Running): void {
    if (t.pending === '') return;
    const data = t.pending;
    t.pending = '';
    t.seq += 1;
    t.buffer.append(data);
    deps.emit({ type: 'data', id, data, seq: t.seq });
  }

  function flushAll(): void {
    timer = undefined;
    for (const [id, t] of terminals) flushOne(id, t);
  }

  return {
    open(id: string, spec: TerminalSpec): { ok: true } | { ok: false; error: string } {
      if (terminals.has(id)) return { ok: false, error: `Terminal ${id} is already open.` };
      let pty: PtyProcess;
      try {
        pty = deps.spawn(spec);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      const t: Running = {
        pty,
        buffer: new OutputBuffer(deps.bufferChars ?? BUFFER_CHARS),
        pending: spec.intro ?? '',
        seq: 0,
        cols: spec.cols,
        rows: spec.rows,
      };
      terminals.set(id, t);
      if (t.pending !== '') timer ??= deps.timers.set(flushAll, FLUSH_MS);
      pty.onData((data) => {
        if (terminals.get(id) !== t) return;
        t.pending += data;
        timer ??= deps.timers.set(flushAll, FLUSH_MS);
      });
      pty.onExit(({ exitCode }) => {
        if (terminals.get(id) !== t || t.exitCode !== undefined) return;
        flushOne(id, t);
        t.exitCode = exitCode;
        deps.emit({ type: 'exit', id, code: exitCode });
      });
      return { ok: true };
    },

    write(id: string, data: string): boolean {
      const t = terminals.get(id);
      if (!t || t.exitCode !== undefined) return false;
      t.pty.write(data);
      return true;
    },

    resize(id: string, cols: number, rows: number): void {
      const t = terminals.get(id);
      if (!t || t.exitCode !== undefined) return;
      const c = Math.max(1, Math.floor(cols));
      const r = Math.max(1, Math.floor(rows));
      if (c === t.cols && r === t.rows) return;
      t.cols = c;
      t.rows = r;
      t.pty.resize(c, r);
    },

    replay(id: string): Replay | undefined {
      const t = terminals.get(id);
      if (!t) return undefined;
      return {
        text: t.buffer.text(),
        seq: t.seq,
        ...(t.exitCode !== undefined ? { exitCode: t.exitCode } : {}),
      };
    },

    close(id: string): void {
      const t = terminals.get(id);
      if (!t) return;
      terminals.delete(id);
      if (t.exitCode === undefined) t.pty.kill();
    },

    closeAll(): void {
      for (const id of [...terminals.keys()]) this.close(id);
      deps.timers.clear(timer);
      timer = undefined;
    },
  };
}

export type PtyHost = ReturnType<typeof ptyHost>;
