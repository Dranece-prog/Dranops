import { describe, expect, it } from 'vitest';

import type { Card } from '../domain/card.js';
import type { Instance } from '../domain/instance.js';
import type { JournalEntry } from '../domain/journal.js';
import type { Note } from '../domain/note.js';
import type { Workflow } from '../domain/workflow.js';
import type { CostLedger } from './costs.js';
import { addEntry, journalDay, tickEntry } from './journal.js';

// Days in UTC keep the tests independent of the machine's time zone.
const dayOf = (iso: string) => iso.slice(0, 10);
const YESTERDAY = '2026-12-14';
const TODAY = '2026-12-15';

const instance = (id: string, extra: Partial<Instance> = {}): Instance => ({
  id,
  projectIds: ['p1'],
  sessionIds: [],
  environment: { kind: 'host' },
  cwd: '/w',
  state: 'active',
  createdAt: '2026-12-01T09:00:00.000Z',
  lastSeenAt: '2026-12-14T17:00:00.000Z',
  ...extra,
});

const workflow = (instanceId: string, events: Workflow['events']): Workflow => ({
  instanceId,
  steps: [
    {
      id: 'plan',
      kind: 'plan',
      mode: 'human',
      state: 'waiting',
      permissions: { access: 'read' },
      modeBy: 'template',
      modelBy: 'template',
      runs: 1,
    },
  ],
  events,
});

const note = (id: string, createdAt: string, instanceId: string, text: string): Note => ({
  id,
  createdAt,
  text,
  author: 'agent',
  instanceId,
});

const ledger = (instanceId: string, marks: [string, number][]): CostLedger => ({
  session: `s-${instanceId}`,
  instance: instanceId,
  marks: marks.map(([ts, costUsd]) => ({ ts, costUsd })),
});

const card = (id: string, state: Card['state']): Card => ({
  id,
  kind: 'dispatch',
  state,
  createdAt: '2026-12-14T10:00:00.000Z',
  reason: 'r',
  proposal: {},
});

const entry = (id: string, day: string, extra: Partial<JournalEntry> = {}): JournalEntry => ({
  id,
  day,
  kind: 'reminder',
  text: `entry ${id}`,
  createdAt: `${day}T08:00:00.000Z`,
  ...extra,
});

describe('journalDay', () => {
  const instances = [
    instance('dev', { ticket: { source: 'local', id: 'WEB-1' } }),
    instance('master', {
      role: 'master',
      feature: { name: 'Export', tickets: [], children: [] },
    }),
    instance('quiet', { ticket: { source: 'local', id: 'WEB-2' } }),
  ];

  it('tells what each instance did on a day: its reports, its notes and what it cost', () => {
    const journal = journalDay({
      day: YESTERDAY,
      today: TODAY,
      dayOf,
      instances,
      workflows: [
        workflow('dev', [
          {
            at: '2026-12-13T10:00:00.000Z',
            by: 'agent',
            stepId: 'analysis',
            kind: 'report',
            value: 'done',
          },
          {
            at: '2026-12-14T11:00:00.000Z',
            by: 'agent',
            stepId: 'plan',
            kind: 'report',
            value: 'done',
          },
          {
            at: '2026-12-14T11:05:00.000Z',
            by: 'user',
            stepId: 'plan',
            kind: 'gate',
            value: 'approved',
          },
        ]),
      ],
      notes: [
        note(
          'n1',
          '2026-12-14T12:00:00.000Z',
          'dev',
          'Found the cause in the cache.\nDetails follow.',
        ),
        note('n2', '2026-12-15T09:00:00.000Z', 'dev', 'Today, not yesterday.'),
      ],
      ledgers: [
        ledger('dev', [
          ['2026-12-13T18:00:00.000Z', 1],
          ['2026-12-14T16:00:00.000Z', 1.5],
        ]),
        ledger('master', [['2026-12-14T09:00:00.000Z', 0.25]]),
        ledger('gone', [['2026-12-14T09:00:00.000Z', 2]]),
      ],
      cards: [],
      entries: [],
      needsYou: [],
    });
    expect(journal.done).toEqual([
      {
        instanceId: 'dev',
        ticket: { source: 'local', id: 'WEB-1' },
        reports: [{ step: 'plan', outcome: 'done' }],
        gates: [{ step: 'plan', decision: 'approved' }],
        notes: ['Found the cause in the cache.'],
        costUsd: 0.5,
      },
      {
        instanceId: 'master',
        feature: 'Export',
        reports: [],
        gates: [],
        notes: [],
        costUsd: 0.25,
      },
      { instanceId: 'gone', reports: [], gates: [], notes: [], costUsd: 2 },
    ]);
  });

  it('tells what waits for the user today: proposals, gates, sessions, and reminders not ticked', () => {
    const journal = journalDay({
      day: TODAY,
      today: TODAY,
      dayOf,
      instances,
      workflows: [workflow('dev', [])],
      notes: [],
      ledgers: [],
      cards: [card('c1', 'waiting'), card('c2', 'approved'), card('c3', 'waiting')],
      entries: [
        entry('old', '2026-12-10'),
        entry('ticked', '2026-12-12', { doneAt: '2026-12-12T18:00:00.000Z' }),
        entry('today', TODAY, { kind: 'meeting' }),
        entry('later', '2026-12-20'),
      ],
      needsYou: ['quiet'],
    });
    expect(journal.done).toEqual([]);
    expect(journal.waiting).toEqual({
      proposals: 2,
      gates: [{ instanceId: 'dev', step: 'plan' }],
      needsYou: ['quiet'],
      reminders: [entry('old', '2026-12-10')],
    });
    expect(journal.entries).toEqual([entry('today', TODAY, { kind: 'meeting' })]);
  });

  it('tells no waiting for a past day: it was then, not now', () => {
    const journal = journalDay({
      day: YESTERDAY,
      today: TODAY,
      dayOf,
      instances,
      workflows: [workflow('dev', [])],
      notes: [],
      ledgers: [],
      cards: [card('c1', 'waiting')],
      entries: [],
      needsYou: ['quiet'],
    });
    expect(journal.waiting).toBeUndefined();
  });
});

describe('journal entries', () => {
  it('adds an entry for a day, and ticks it off once', () => {
    const added = addEntry([], {
      id: 'e1',
      day: TODAY,
      kind: 'meeting',
      text: '  Review with the team  ',
      createdAt: '2026-12-15T08:00:00.000Z',
    });
    expect(added).toEqual({
      ok: true,
      value: [entry('e1', TODAY, { kind: 'meeting', text: 'Review with the team' })],
    });
    const entries = added.ok ? added.value : [];
    const ticked = tickEntry(entries, 'e1', '2026-12-15T10:00:00.000Z');
    expect(ticked.ok && ticked.value[0]?.doneAt).toBe('2026-12-15T10:00:00.000Z');
    const again = tickEntry(ticked.ok ? ticked.value : [], 'e1', '2026-12-15T11:00:00.000Z');
    expect(again.ok && again.value[0]?.doneAt).toBe('2026-12-15T10:00:00.000Z');
    expect(tickEntry(entries, 'nope', '2026-12-15T10:00:00.000Z')).toEqual({
      ok: false,
      error: 'No journal entry nope.',
    });
  });

  it('refuses an empty entry or a day that is not one', () => {
    const base = { id: 'e', kind: 'reminder' as const, createdAt: '2026-12-15T08:00:00.000Z' };
    expect(addEntry([], { ...base, day: TODAY, text: '  ' })).toEqual({
      ok: false,
      error: 'A journal entry needs a text.',
    });
    expect(addEntry([], { ...base, day: '15/12/2026', text: 'x' })).toEqual({
      ok: false,
      error: 'Not a day: 15/12/2026. Use YYYY-MM-DD.',
    });
    // A day no calendar has is not moved to the next month.
    expect(addEntry([], { ...base, day: '2026-02-31', text: 'x' })).toEqual({
      ok: false,
      error: 'Not a day: 2026-02-31. Use YYYY-MM-DD.',
    });
  });
});
