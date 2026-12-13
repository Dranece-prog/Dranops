// Messages between the main process and the pseudo-terminal utility process.

import type { TerminalSpec } from './pty-host.js';

/** `n` numbers a request that expects an answer; 0 when none is expected. */
export type HostRequest =
  | { readonly n: number; readonly op: 'open'; readonly id: string; readonly spec: TerminalSpec }
  | { readonly n: number; readonly op: 'replay'; readonly id: string }
  | { readonly n: number; readonly op: 'write'; readonly id: string; readonly data: string }
  | {
      readonly n: number;
      readonly op: 'resize';
      readonly id: string;
      readonly cols: number;
      readonly rows: number;
    }
  | { readonly n: number; readonly op: 'close'; readonly id: string };

export interface HostReply {
  readonly type: 'reply';
  readonly n: number;
  readonly result: unknown;
}
