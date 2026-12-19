// The journal: what was done on a day, told from what Dranops already keeps
// (workflow reports and gates, notes, the cost ledgers), and what waits for
// the user today. Nothing in it is typed by hand but the user's own entries.

import { fail, ok, type Result } from '../result.js';
import type { Card } from '../domain/card.js';
import type { Instance } from '../domain/instance.js';
import { DAY_PATTERN, type JournalEntry } from '../domain/journal.js';
import type { Note } from '../domain/note.js';
import type { TicketRef } from '../domain/ticket.js';
import type { Workflow } from '../domain/workflow.js';
import { costByDay, type CostLedger } from './costs.js';

/** What one instance did on a day. */
export interface JournalWork {
  readonly instanceId: string;
  readonly ticket?: TicketRef;
  /** A master's feature. */
  readonly feature?: string;
  readonly reports: readonly { readonly step: string; readonly outcome: string }[];
  /** The user's decisions at its gates. */
  readonly gates: readonly { readonly step: string; readonly decision: string }[];
  /** The first line of each note written on it that day. */
  readonly notes: readonly string[];
  /** What it spent that day, at API prices, when its cost was kept. */
  readonly costUsd?: number;
}

/** What waits for the user now. */
export interface JournalWaiting {
  /** Proposals from agents not decided yet. */
  readonly proposals: number;
  readonly gates: readonly { readonly instanceId: string; readonly step: string }[];
  /** Instances whose session needs the user. */
  readonly needsYou: readonly string[];
  /** Entries of earlier days not ticked off. */
  readonly reminders: readonly JournalEntry[];
}

export interface Journal {
  readonly day: string;
  readonly done: readonly JournalWork[];
  /** Only for today: what waited on another day is not known now. */
  readonly waiting?: JournalWaiting;
  /** The user's entries for that day. */
  readonly entries: readonly JournalEntry[];
}

export interface JournalInput {
  readonly day: string;
  readonly today: string;
  /** The day a time falls in, in the user's time zone. */
  readonly dayOf: (iso: string) => string;
  readonly instances: readonly Pick<Instance, 'id' | 'ticket' | 'feature'>[];
  readonly workflows: readonly Workflow[];
  readonly notes: readonly Note[];
  readonly ledgers: readonly CostLedger[];
  readonly cards: readonly Card[];
  readonly entries: readonly JournalEntry[];
  /** Instances whose session needs the user now, as the overview tells. */
  readonly needsYou: readonly string[];
}

export function journalDay(input: JournalInput): Journal {
  const { day, dayOf } = input;
  const on = (iso: string) => dayOf(iso) === day;
  const ids: string[] = [];
  const seen = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  for (const i of input.instances) seen(i.id);
  for (const l of input.ledgers) if (l.instance !== undefined) seen(l.instance);

  const done: JournalWork[] = [];
  for (const id of ids) {
    const instance = input.instances.find((i) => i.id === id);
    const events = input.workflows
      .filter((w) => w.instanceId === id)
      .flatMap((w) => w.events)
      .filter((e) => on(e.at));
    const reports = events
      .filter((e) => e.kind === 'report')
      .map((e) => ({ step: e.stepId, outcome: e.value }));
    const gates = events
      .filter((e) => e.kind === 'gate' && e.by === 'user')
      .map((e) => ({ step: e.stepId, decision: e.value }));
    const notes = input.notes
      .filter((n) => n.instanceId === id && on(n.createdAt))
      .map((n) => n.text.split('\n')[0]?.trim() ?? '');
    const spent = costByDay(
      input.ledgers.filter((l) => l.instance === id),
      dayOf,
    ).get(day);
    const cost = spent !== undefined && spent > 0 ? spent : undefined;
    if (reports.length === 0 && gates.length === 0 && notes.length === 0 && cost === undefined) {
      continue;
    }
    done.push({
      instanceId: id,
      ...(instance?.ticket ? { ticket: instance.ticket } : {}),
      ...(instance?.feature ? { feature: instance.feature.name } : {}),
      reports,
      gates,
      notes,
      ...(cost !== undefined ? { costUsd: cost } : {}),
    });
  }

  const entries = input.entries.filter((e) => e.day === day);
  if (day !== input.today) return { day, done, entries };
  const waiting: JournalWaiting = {
    proposals: input.cards.filter((c) => c.state === 'waiting').length,
    gates: input.workflows.flatMap((w) =>
      w.steps
        .filter((s) => s.state === 'waiting')
        .map((s) => ({ instanceId: w.instanceId, step: s.id })),
    ),
    needsYou: [...input.needsYou],
    reminders: input.entries.filter((e) => e.day < day && e.doneAt === undefined),
  };
  return { day, done, waiting, entries };
}

/** A day a calendar has: the 31st of February is read as a day of March, and refused. */
function isDay(day: string): boolean {
  if (!DAY_PATTERN.test(day)) return false;
  const time = Date.parse(`${day}T00:00:00.000Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === day;
}

/** Adds a reminder or a meeting for a day. */
export function addEntry(
  entries: readonly JournalEntry[],
  entry: JournalEntry,
): Result<JournalEntry[]> {
  const text = entry.text.trim();
  if (text === '') return fail('A journal entry needs a text.');
  if (!isDay(entry.day)) {
    return fail(`Not a day: ${entry.day}. Use YYYY-MM-DD.`);
  }
  return ok([...entries, { ...entry, text }]);
}

/** Ticks an entry off; one already ticked keeps its time. */
export function tickEntry(
  entries: readonly JournalEntry[],
  id: string,
  nowIso: string,
): Result<JournalEntry[]> {
  if (!entries.some((e) => e.id === id)) return fail(`No journal entry ${id}.`);
  return ok(
    entries.map((e) => (e.id === id && e.doneAt === undefined ? { ...e, doneAt: nowIso } : e)),
  );
}
