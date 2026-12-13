// Where the overview comes from: the user's real data, or the demo's script.

import type { Language } from '@dranops/core';

import type { InstanceView, Outcome, Overview } from '../shared/contract.js';

/** One pass of the overview, before the window-only fields are added. */
export type Snapshot = Omit<Overview, 'demo' | 'pseudo' | 'error'>;

export interface Source {
  readonly demo: boolean;
  collect(): Promise<Snapshot>;
  /** Marks these sessions as seen now. */
  markSeen(sessionIds: readonly string[]): Promise<void>;
  setLanguage(language: Language): Promise<Outcome>;
  openTerminal(instance: InstanceView): Promise<Outcome>;
  startTicket(ticketId: string): Promise<Outcome>;
  /** Folders whose changes call for a pass at once (on this machine only). */
  readonly watched: readonly string[];
}
