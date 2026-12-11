import type { SessionFacts } from './session.js';

/** A process as an agent CLI declared it: its pid and, when known, its start time. */
export interface ProcessRef {
  readonly pid: number;
  /**
   * Start time as the agent CLI recorded it, in the unit of its platform (Windows
   * creation time in 100 ns steps, Linux clock ticks since boot). Opaque here.
   */
  readonly start?: bigint;
}

/**
 * Tells which processes are running. A pid reused by another process (its start
 * time differs from the declared one) is not alive. `unknown` when it cannot be checked.
 */
export interface ProcessTable {
  check(processes: readonly ProcessRef[]): Promise<(boolean | 'unknown')[]>;
}

export interface SnapshotOptions {
  /** Also report ended sessions whose transcript changed at or after this ISO time. */
  readonly endedSince?: string;
  /** Session ids to report even when ended long ago (those of known instances). */
  readonly include?: readonly string[];
}

/** The single boundary between Dranops and one agent CLI. */
export interface AgentAdapter {
  /** Live sessions, plus the ended ones the options ask for. */
  snapshot(options?: SnapshotOptions): Promise<SessionFacts[]>;
}
