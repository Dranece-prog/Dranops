// Where the overview comes from: the user's real data, or the demo's script.

import type { Language } from '@dranops/core';

import type {
  InstanceView,
  LaunchChoice,
  Message,
  Outcome,
  Overview,
  StartPreviewView,
  TicketDetail,
} from '../shared/contract.js';

/** One pass of the overview, before the window-only fields are added. */
export type Snapshot = Omit<Overview, 'demo' | 'pseudo' | 'error'>;

export interface Source {
  readonly demo: boolean;
  collect(): Promise<Snapshot>;
  /** Marks these sessions as seen now. */
  markSeen(sessionIds: readonly string[]): Promise<void>;
  setLanguage(language: Language): Promise<Outcome>;
  openTerminal(instance: InstanceView): Promise<Outcome>;
  /** Remembers the filter of a ticket list: `*` or a project key. */
  setTicketFilter(scope: string, text: string): Promise<Outcome>;
  /** Reads GitHub again for a project, or for all linked ones. */
  syncTickets(projectKey: string | undefined): Promise<Outcome>;
  /** Fetches origin into the project's repository, on its side. */
  fetchOrigin(projectKey: string): Promise<Outcome>;
  ticketDetail(
    id: string,
  ): Promise<{ ok: true; detail: TicketDetail } | { ok: false; error: Message }>;
  /** What a start with these choices would do; changes nothing. */
  previewStart(
    choice: LaunchChoice,
  ): Promise<{ ok: true; preview: StartPreviewView } | { ok: false; error: Message }>;
  /** Folders whose changes call for a pass at once (on this machine only). */
  readonly watched: readonly string[];
}
