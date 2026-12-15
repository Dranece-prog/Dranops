// A master's notes for a child that works in a terminal of the app: typed at
// its prompt, as one line, once the session waits for the user. A child that
// follows a workflow gets them in its next step's prompt instead.

import { masterNoteLine, notesToDeliver, type Language, type Note } from '@dranops/core';

import type { InstanceView } from '../shared/contract.js';

/** The session statuses at which a line typed reaches the agent as a message. */
const WAITING = new Set<string>(['idle', 'unread']);

export interface NotesToType {
  readonly key: string;
  readonly ids: readonly string[];
  readonly line: string;
}

export function notesToType(options: {
  readonly views: readonly InstanceView[];
  readonly notes: readonly Note[];
  /** Whether the app holds the session's terminal, and the agent is up in it. */
  readonly ready: (key: string) => boolean;
  readonly language: Language;
}): NotesToType[] {
  return options.views.flatMap((view) => {
    if (view.instanceId === undefined || !WAITING.has(view.status)) return [];
    if (view.workflow !== undefined && view.workflow.next !== 'finished') return [];
    const notes = notesToDeliver(options.notes, view.instanceId);
    if (notes.length === 0 || !options.ready(view.key)) return [];
    return [
      {
        key: view.key,
        ids: notes.map((n) => n.id),
        line: masterNoteLine(
          notes.map((n) => n.text),
          options.language,
        ),
      },
    ];
  });
}
