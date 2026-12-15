// The journal as the window shows it: each instance named as the list names
// it, with its key so the window can open it.

import type { Journal, JournalEntry } from '@dranops/core';

import type {
  InstanceView,
  JournalEntryView,
  JournalInstanceView,
  JournalView,
} from '../shared/contract.js';

function entryView(entry: JournalEntry): JournalEntryView {
  return {
    id: entry.id,
    day: entry.day,
    kind: entry.kind,
    text: entry.text,
    done: entry.doneAt !== undefined,
  };
}

export function journalView(
  journal: Journal,
  instances: readonly InstanceView[],
  today: string,
): JournalView {
  const named = (id: string, fallback?: string): JournalInstanceView => {
    const listed = instances.find((v) => v.instanceId === id);
    const label = fallback ?? listed?.ticketId ?? listed?.feature?.name ?? listed?.title ?? id;
    return { label, ...(listed ? { key: listed.key } : {}) };
  };
  const waiting = journal.waiting;
  return {
    day: journal.day,
    today,
    done: journal.done.map((w) => ({
      ...named(w.instanceId, w.ticket?.id ?? w.feature),
      reports: w.reports,
      gates: w.gates,
      notes: w.notes,
      ...(w.costUsd !== undefined ? { costUsd: w.costUsd } : {}),
    })),
    ...(waiting
      ? {
          waiting: {
            proposals: waiting.proposals,
            gates: waiting.gates.map((g) => ({ ...named(g.instanceId), step: g.step })),
            needsYou: waiting.needsYou.map((id) => named(id)),
            reminders: waiting.reminders.map(entryView),
          },
        }
      : {}),
    entries: journal.entries.map(entryView),
  };
}
