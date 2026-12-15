import { describe, expect, it } from 'vitest';

import type { Card } from '../domain/card.js';
import type { Note } from '../domain/note.js';
import {
  cardStatusText,
  decideCard,
  markDelivered,
  notesFor,
  notesToDeliver,
  proposalCard,
} from './cards.js';

const NOW = '2026-01-01T10:00:00.000Z';

describe('proposalCard', () => {
  it('turns a proposing tool call into a waiting card, its reason apart', () => {
    expect(
      proposalCard(
        'propose_dispatch',
        { ticket: 'API-1', scope: 'review', reason: 'Ready for review.' },
        { instanceId: 'inst-1' },
        'card-1',
        NOW,
      ),
    ).toEqual({
      id: 'card-1',
      kind: 'dispatch',
      state: 'waiting',
      createdAt: NOW,
      instanceId: 'inst-1',
      reason: 'Ready for review.',
      proposal: { ticket: 'API-1', scope: 'review' },
    });
    expect(proposalCard('propose_agent', { name: 'x', reason: 'r' }, {}, 'c', NOW)?.kind).toBe(
      'agent',
    );
    expect(proposalCard('propose_ticket_sync', { reason: 'r' }, {}, 'c', NOW)?.kind).toBe('sync');
    expect(
      proposalCard(
        'propose_remote_command',
        { server: 'app-1', command: 'df -h', reason: 'r' },
        {},
        'c',
        NOW,
      ),
    ).toMatchObject({ kind: 'command', proposal: { server: 'app-1', command: 'df -h' } });
    expect(
      proposalCard('propose_local_command', { command: 'ipconfig', reason: 'r' }, {}, 'c', NOW)
        ?.kind,
    ).toBe('command');
    expect(
      proposalCard(
        'propose_service',
        { name: 'Tunnel', command: 'ssh -N x', reason: 'r' },
        {},
        'c',
        NOW,
      )?.kind,
    ).toBe('service');
    expect(proposalCard('list_projects', {}, {}, 'c', NOW)).toBeUndefined();
  });
});

describe('decideCard', () => {
  const waiting: Card = {
    id: 'card-1',
    kind: 'sync',
    state: 'waiting',
    createdAt: NOW,
    reason: 'r',
    proposal: {},
  };

  it('records the decision once, with what was done', () => {
    const decided = decideCard([waiting], 'card-1', 'approved', 'WEB synced.', NOW);
    const [approved] = decided;
    expect(approved).toEqual({
      ...waiting,
      state: 'approved',
      decidedAt: NOW,
      outcome: 'WEB synced.',
    });
    expect(() => decideCard(decided, 'card-1', 'rejected', undefined, NOW)).toThrow(
      'The card card-1 was approved already.',
    );
    expect(() => decideCard([], 'card-9', 'rejected', undefined, NOW)).toThrow('No card card-9.');
  });
});

describe('cardStatusText', () => {
  it('tells the agent where its proposal stands', () => {
    const base: Card = {
      id: 'card-1',
      kind: 'dispatch',
      state: 'waiting',
      createdAt: NOW,
      reason: 'r',
      proposal: {},
    };
    expect(cardStatusText(base)).toBe(
      'card-1 waits for the user (proposed 2026-01-01T10:00:00.000Z).',
    );
    expect(
      cardStatusText({ ...base, state: 'approved', decidedAt: NOW, outcome: 'Started demo-0007.' }),
    ).toBe('card-1 was approved by the user: Started demo-0007.');
    expect(cardStatusText({ ...base, state: 'rejected', decidedAt: NOW })).toBe(
      'card-1 was rejected by the user: do not do it another way.',
    );
  });
});

describe('notesFor', () => {
  const note = (id: string, createdAt: string, extra: Partial<Note>): Note => ({
    id,
    createdAt,
    text: id,
    author: 'agent',
    ...extra,
  });
  const notes = [
    note('a', '2026-01-01T09:00:00Z', { ticket: 'API-1', instanceId: 'i1' }),
    note('b', '2026-01-01T11:00:00Z', { ticket: 'API-1' }),
    note('c', '2026-01-01T10:00:00Z', { instanceId: 'i2' }),
  ];

  it("gives a ticket's notes, or an instance's, newest first", () => {
    expect(notesFor(notes, { ticket: 'API-1' }).map((n) => n.id)).toEqual(['b', 'a']);
    expect(notesFor(notes, { instanceId: 'i2' }).map((n) => n.id)).toEqual(['c']);
  });
});

describe('notesToDeliver', () => {
  const note = (id: string, createdAt: string, extra: Partial<Note> = {}): Note => ({
    id,
    createdAt,
    text: `text of ${id}`,
    author: 'agent',
    ...extra,
  });
  const notes = [
    note('n3', '2026-01-01T10:03:00.000Z', { to: 'child-1', instanceId: 'child-1' }),
    note('n1', '2026-01-01T10:01:00.000Z', { to: 'child-1', instanceId: 'child-1' }),
    note('n2', '2026-01-01T10:02:00.000Z', { to: 'child-2', instanceId: 'child-2' }),
    note('n0', '2026-01-01T10:00:00.000Z', {
      to: 'child-1',
      instanceId: 'child-1',
      deliveredAt: '2026-01-01T10:00:30.000Z',
    }),
    note('n4', '2026-01-01T10:04:00.000Z', { instanceId: 'child-1' }),
  ];

  it('gives the notes sent to an instance and not delivered yet, oldest first', () => {
    expect(notesToDeliver(notes, 'child-1').map((n) => n.id)).toEqual(['n1', 'n3']);
    expect(notesToDeliver(notes, 'child-9')).toEqual([]);
  });

  it('marks notes delivered once, leaving the others as they are', () => {
    const marked = markDelivered(notes, ['n1', 'n0'], NOW);
    expect(marked.find((n) => n.id === 'n1')?.deliveredAt).toBe(NOW);
    expect(marked.find((n) => n.id === 'n0')?.deliveredAt).toBe('2026-01-01T10:00:30.000Z');
    expect(marked.find((n) => n.id === 'n3')?.deliveredAt).toBeUndefined();
    expect(notesToDeliver(marked, 'child-1').map((n) => n.id)).toEqual(['n3']);
  });
});
