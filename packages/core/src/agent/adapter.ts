import type { SessionFacts } from './session.js';

/** Tells whether a process is running; `unknown` when it cannot be checked. */
export interface ProcessTable {
  isAlive(pid: number): Promise<boolean | 'unknown'>;
}

/** The single boundary between Dranops and one agent CLI. */
export interface AgentAdapter {
  /**
   * Live sessions, plus ended ones whose transcript changed at or after
   * `endedSince` (ISO time) when it is given.
   */
  snapshot(options?: { readonly endedSince?: string }): Promise<SessionFacts[]>;
}
