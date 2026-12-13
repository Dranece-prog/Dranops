// The main process's side of the pseudo-terminal utility process: requests and
// their answers, events passed on, and a fresh process when one dies (its
// terminals are then reported as ended, with code -1).

import type { HostEvent, Replay, TerminalSpec } from './pty-host.js';
import type { HostReply, HostRequest } from './pty-protocol.js';

/** What the client needs of a utility process; given, so tests use a fake one. */
export interface HostPort {
  post(request: HostRequest): void;
  onMessage(listener: (message: HostReply | HostEvent) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}

/** Code reported for the terminals of a utility process that died. */
export const LOST_CODE = -1;

export function ptyClient(start: () => HostPort, emit: (event: HostEvent) => void) {
  let port: HostPort | undefined;
  let next = 1;
  const waiting = new Map<number, (result: unknown) => void>();
  const open = new Set<string>();

  function connect(): HostPort {
    if (port) return port;
    const fresh = start();
    port = fresh;
    fresh.onMessage((message) => {
      if (message.type === 'reply') {
        const resolve = waiting.get(message.n);
        waiting.delete(message.n);
        resolve?.(message.result);
        return;
      }
      if (message.type === 'exit') open.delete(message.id);
      emit(message);
    });
    fresh.onExit(() => {
      if (port !== fresh) return;
      port = undefined;
      for (const resolve of waiting.values()) resolve(undefined);
      waiting.clear();
      for (const id of [...open]) emit({ type: 'exit', id, code: LOST_CODE });
      open.clear();
    });
    return fresh;
  }

  function ask<T>(build: (n: number) => HostRequest): Promise<T> {
    const n = next;
    next += 1;
    return new Promise<T>((resolve) => {
      waiting.set(n, resolve as (result: unknown) => void);
      connect().post(build(n));
    });
  }

  /** Sends to a running process only: nothing to say to one that is not there. */
  function tell(request: HostRequest): void {
    port?.post(request);
  }

  return {
    async open(
      id: string,
      spec: TerminalSpec,
    ): Promise<{ ok: true } | { ok: false; error: string }> {
      open.add(id);
      const result =
        (await ask<{ ok: true } | { ok: false; error: string } | undefined>((n) => ({
          n,
          op: 'open',
          id,
          spec,
        }))) ?? ({ ok: false, error: 'The terminal process stopped.' } as const);
      if (!result.ok) open.delete(id);
      return result;
    },
    replay(id: string): Promise<Replay | undefined> {
      return ask<Replay | undefined>((n) => ({ n, op: 'replay', id }));
    },
    write(id: string, data: string): void {
      tell({ n: 0, op: 'write', id, data });
    },
    resize(id: string, cols: number, rows: number): void {
      tell({ n: 0, op: 'resize', id, cols, rows });
    },
    close(id: string): void {
      open.delete(id);
      tell({ n: 0, op: 'close', id });
    },
    isOpen(id: string): boolean {
      return open.has(id);
    },
    shutdown(): void {
      const current = port;
      port = undefined;
      open.clear();
      current?.kill();
    },
  };
}

export type PtyClient = ReturnType<typeof ptyClient>;
