// Cards: the proposals agents make through the tools, decided by the user.

import type { Card, CardKind, CardState } from '../domain/card.js';
import type { Note } from '../domain/note.js';

const KIND_OF_TOOL: Readonly<Record<string, CardKind>> = {
  propose_dispatch: 'dispatch',
  propose_agent: 'agent',
  propose_ticket_sync: 'sync',
  propose_service: 'service',
  propose_remote_command: 'command',
  propose_local_command: 'command',
};

/** The card a proposing tool call makes; undefined for a tool that does not propose. */
export function proposalCard(
  tool: string,
  args: Readonly<Record<string, string | readonly string[]>>,
  caller: { readonly instanceId?: string },
  id: string,
  now: string,
): Card | undefined {
  const kind = KIND_OF_TOOL[tool];
  if (kind === undefined) return undefined;
  const { reason, ...proposal } = args;
  return {
    id,
    kind,
    state: 'waiting',
    createdAt: now,
    ...(caller.instanceId !== undefined ? { instanceId: caller.instanceId } : {}),
    reason: typeof reason === 'string' ? reason : '',
    proposal,
  };
}

/** Records the user's decision; a card is decided once. */
export function decideCard(
  cards: readonly Card[],
  id: string,
  state: Exclude<CardState, 'waiting'>,
  outcome: string | undefined,
  now: string,
): Card[] {
  const card = cards.find((c) => c.id === id);
  if (!card) throw new Error(`No card ${id}.`);
  if (card.state !== 'waiting') throw new Error(`The card ${id} was ${card.state} already.`);
  return cards.map((c) =>
    c.id === id
      ? { ...c, state, decidedAt: now, ...(outcome !== undefined ? { outcome } : {}) }
      : c,
  );
}

/** Where a proposal stands, for the agent that made it. */
export function cardStatusText(card: Card): string {
  switch (card.state) {
    case 'waiting':
      return `${card.id} waits for the user (proposed ${card.createdAt}).`;
    case 'approved':
      return `${card.id} was approved by the user${card.outcome !== undefined ? `: ${card.outcome}` : '.'}`;
    case 'rejected':
      return `${card.id} was rejected by the user: do not do it another way.`;
  }
}

/** The notes of a ticket, or of an instance, newest first. */
export function notesFor(
  notes: readonly Note[],
  about: { readonly ticket?: string; readonly instanceId?: string },
): Note[] {
  return notes
    .filter((n) =>
      about.ticket !== undefined ? n.ticket === about.ticket : n.instanceId === about.instanceId,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The notes sent to an instance that have not reached its session yet, oldest first. */
export function notesToDeliver(notes: readonly Note[], instanceId: string): Note[] {
  return notes
    .filter((n) => n.to === instanceId && n.deliveredAt === undefined)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Records that these notes reached their session; a note is delivered once. */
export function markDelivered(notes: readonly Note[], ids: readonly string[], now: string): Note[] {
  return notes.map((n) =>
    ids.includes(n.id) && n.deliveredAt === undefined ? { ...n, deliveredAt: now } : n,
  );
}
