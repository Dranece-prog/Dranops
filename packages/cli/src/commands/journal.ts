import { parseArgs } from 'node:util';

import {
  addEntry,
  cardsSpec,
  DAY_PATTERN,
  instancesSpec,
  journalDay,
  journalSpec,
  notesSpec,
  tickEntry,
  workflowsSpec,
  type Instance,
  type Journal,
  type JournalEntry,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, type Context } from '../context.js';
import { rowsNow } from './sessions.js';

export const JOURNAL_USAGE = [
  'dranops journal [--day YYYY-MM-DD]',
  'dranops journal add <text> [--meeting] [--day YYYY-MM-DD]',
  'dranops journal done <entry id>',
];

const DAY_MS = 86_400_000;

const usd = (amount: number): string => (amount < 0.01 ? '<$0.01' : `$${amount.toFixed(2)}`);

/** How the journal names an instance: its ticket, its feature, else its id. */
function label(id: string, instances: readonly Instance[]): string {
  const instance = instances.find((i) => i.id === id);
  return instance?.ticket?.id ?? instance?.feature?.name ?? id;
}

function checkDay(day: string): string {
  if (!DAY_PATTERN.test(day) || Number.isNaN(Date.parse(day))) {
    throw new CommandError(`Not a day: ${day}. Use YYYY-MM-DD.`);
  }
  return day;
}

async function journalOf(ctx: Context, day: string, today: string): Promise<Journal> {
  const instances = await loadOrFail(ctx.store, instancesSpec);
  // What waits is known for today only: no need to read the sessions otherwise.
  const rows = day === today ? await rowsNow(ctx, false) : [];
  return journalDay({
    day,
    today,
    dayOf: ctx.dayOf,
    instances,
    workflows: await loadOrFail(ctx.store, workflowsSpec),
    notes: await loadOrFail(ctx.store, notesSpec),
    ledgers: await ctx.hooks.costs(),
    cards: await loadOrFail(ctx.store, cardsSpec),
    entries: await loadOrFail(ctx.store, journalSpec),
    needsYou: rows.flatMap((r) =>
      r.instance !== undefined &&
      (r.status.status.startsWith('needs-you') || r.status.status === 'blocked')
        ? [r.instance.id]
        : [],
    ),
  });
}

function doneLines(journal: Journal, heading: string, instances: readonly Instance[]): string[] {
  if (journal.done.length === 0) return [`${heading} nothing recorded`];
  return [
    heading,
    ...journal.done.map((w) => {
      const parts = [
        ...w.reports.map((r) => `reported ${r.step} (${r.outcome})`),
        ...w.gates.map((g) => `${g.decision} at the gate of ${g.step}`),
        ...w.notes.map((n) => `note: ${n}`),
        ...(w.costUsd !== undefined ? [usd(w.costUsd)] : []),
      ];
      return `  ${label(w.instanceId, instances)}: ${parts.join('; ')}`;
    }),
  ];
}

function waitingLines(journal: Journal, instances: readonly Instance[]): string[] {
  const waiting = journal.waiting;
  if (!waiting) return [];
  const proposals = waiting.proposals;
  const lines = [
    ...(proposals > 0
      ? [`  ${String(proposals)} proposal${proposals === 1 ? '' : 's'} from agents to decide`]
      : []),
    ...waiting.gates.map(
      (g) => `  ${label(g.instanceId, instances)} waits at the gate of ${g.step}`,
    ),
    ...waiting.needsYou.map((id) => `  ${label(id, instances)} needs you`),
    ...waiting.reminders.map((e) => `  Reminder of ${e.day}, not ticked off: ${e.text} (${e.id})`),
  ];
  const heading = `Waiting today, ${journal.day}:`;
  return lines.length === 0 ? [`${heading} nothing`] : [heading, ...lines];
}

function entryLines(journal: Journal): string[] {
  const heading = `Entries of ${journal.day}:`;
  if (journal.entries.length === 0) return [`${heading} none`];
  return [
    heading,
    ...journal.entries.map(
      (e) => `  [${e.doneAt !== undefined ? 'x' : ' '}] ${e.kind}: ${e.text} (${e.id})`,
    ),
  ];
}

async function show(ctx: Context, day: string | undefined): Promise<void> {
  const now = ctx.now();
  const today = ctx.dayOf(now);
  const instances = await loadOrFail(ctx.store, instancesSpec);
  let lines: string[];
  if (day !== undefined) {
    const journal = await journalOf(ctx, checkDay(day), today);
    const heading = day === today ? `Done today, ${day}:` : `Done on ${day}:`;
    lines = [
      ...doneLines(journal, heading, instances),
      ...waitingLines(journal, instances),
      ...entryLines(journal),
    ];
  } else {
    const yesterday = ctx.dayOf(new Date(Date.parse(now) - DAY_MS).toISOString());
    const past = await journalOf(ctx, yesterday, today);
    const present = await journalOf(ctx, today, today);
    lines = [
      ...doneLines(past, `Done yesterday, ${yesterday}:`, instances),
      ...waitingLines(present, instances),
      ...entryLines(present),
    ];
  }
  for (const line of lines) ctx.io.out(line);
}

async function add(args: readonly string[], ctx: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { meeting: { type: 'boolean', default: false }, day: { type: 'string' } },
  });
  const now = ctx.now();
  const entry: JournalEntry = {
    id: ctx.newId(),
    day: values.day ?? ctx.dayOf(now),
    kind: values.meeting ? 'meeting' : 'reminder',
    text: positionals.join(' '),
    createdAt: now,
  };
  const checked = addEntry([], entry);
  if (!checked.ok) throw new CommandError(checked.error);
  const [added] = checked.value;
  await updateOrFail(ctx.store, journalSpec, (entries) => [...entries, ...checked.value]);
  if (added) ctx.io.out(`Added a ${added.kind} for ${added.day}: ${added.text} (${added.id})`);
}

async function done(args: readonly string[], ctx: Context): Promise<void> {
  const [id] = args;
  if (id === undefined) {
    throw new CommandError('Name the entry to tick off: dranops journal done <id>.');
  }
  const entries = await loadOrFail(ctx.store, journalSpec);
  const ticked = tickEntry(entries, id, ctx.now());
  if (!ticked.ok) throw new CommandError(ticked.error);
  await updateOrFail(ctx.store, journalSpec, (fresh) => {
    const again = tickEntry(fresh, id, ctx.now());
    return again.ok ? again.value : fresh;
  });
  ctx.io.out(`Ticked off: ${ticked.value.find((e) => e.id === id)?.text ?? id}`);
}

export async function journalCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  if (sub === 'add') {
    await add(rest, ctx);
    return;
  }
  if (sub === 'done') {
    await done(rest, ctx);
    return;
  }
  const { values } = parseArgs({ args: [...args], options: { day: { type: 'string' } } });
  await show(ctx, values.day);
}
