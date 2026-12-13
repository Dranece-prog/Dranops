import { describe, expect, it } from 'vitest';

import type { Ticket } from '../domain/ticket.js';
import type { Result } from '../result.js';
import {
  DEFAULT_TICKET_FILTER,
  filterTickets,
  isStaleList,
  parseTicketFilter,
  rememberedFilter,
  rememberFilter,
} from './ticket-filter.js';

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const ticket = (id: string, extra: Partial<Ticket> = {}): Ticket => ({
  ref: { source: 'github', id },
  title: `Title of ${id}`,
  body: '',
  state: 'open',
  projectIds: ['p1'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

const TICKETS = [
  ticket('EXR-1', { labels: ['bug'], assignees: ['user-a'], milestone: 'Cycle 4' }),
  ticket('EXR-2', { labels: ['bug', 'wontfix'], assignees: ['user-b'] }),
  ticket('EXR-3', { state: 'closed', labels: ['docs'] }),
  ticket('EXR-4', { labels: ['good first issue'] }),
  { ...ticket('APP-1', { title: 'Local work' }), ref: { source: 'local' as const, id: 'APP-1' } },
];

const ids = (text: string, login?: string) =>
  filterTickets(TICKETS, value(parseTicketFilter(text)), login).shown.map((t) => t.ref.id);

describe('ticket filters', () => {
  it('shows open tickets by default and counts the others as hidden', () => {
    const result = filterTickets(TICKETS, value(parseTicketFilter(DEFAULT_TICKET_FILTER)));
    expect(result.shown.map((t) => t.ref.id)).toEqual(['EXR-1', 'EXR-2', 'EXR-4', 'APP-1']);
    expect(result.hidden).toBe(1);
  });

  it('keeps tickets that hold every rule', () => {
    expect(ids('label:bug state:open')).toEqual(['EXR-1', 'EXR-2']);
    expect(ids('label:bug assignee:user-b')).toEqual(['EXR-2']);
    expect(ids('state:all')).toHaveLength(5);
  });

  it('turns a rule around with a leading dash', () => {
    expect(ids('label:bug -label:wontfix')).toEqual(['EXR-1']);
    expect(ids('-source:local state:open')).toEqual(['EXR-1', 'EXR-2', 'EXR-4']);
    expect(ids('-assignee:* state:open')).toEqual(['EXR-4', 'APP-1']);
  });

  it('reads @me as the GitHub login, and as nobody when it is not known', () => {
    expect(ids('assignee:@me', 'user-a')).toEqual(['EXR-1']);
    expect(ids('assignee:@me')).toEqual([]);
    expect(ids('-assignee:@me state:open')).toEqual(['EXR-1', 'EXR-2', 'EXR-4', 'APP-1']);
  });

  it('takes quoted values, cycle as the milestone, and words in the id or title', () => {
    expect(ids('label:"good first issue"')).toEqual(['EXR-4']);
    expect(ids('cycle:"cycle 4"')).toEqual(['EXR-1']);
    expect(ids('local')).toEqual(['APP-1']);
    expect(ids('exr-3')).toEqual(['EXR-3']);
  });

  it('refuses what it cannot read, saying why', () => {
    expect(parseTicketFilter('owner:me')).toEqual({
      ok: false,
      error: 'Unknown filter "owner:" (state, label, assignee, milestone, source).',
    });
    expect(parseTicketFilter('state:done').ok).toBe(false);
    expect(parseTicketFilter('label:').ok).toBe(false);
    expect(parseTicketFilter('label:"open').ok).toBe(false);
  });

  it('reads an empty filter as no rule', () => {
    expect(value(parseTicketFilter('  '))).toEqual([]);
  });
});

describe('remembered filters', () => {
  it('gives the default to a list nobody filtered, and stores only a change', () => {
    expect(rememberedFilter([], '*')).toBe(DEFAULT_TICKET_FILTER);
    const stored = rememberFilter([], 'p1', ' label:bug ');
    expect(stored).toEqual([{ scope: 'p1', text: 'label:bug' }]);
    expect(rememberedFilter(stored, 'p1')).toBe('label:bug');
    expect(rememberedFilter(stored, '*')).toBe(DEFAULT_TICKET_FILTER);
    expect(rememberFilter(stored, 'p1', DEFAULT_TICKET_FILTER)).toEqual([]);
  });
});

describe('isStaleList', () => {
  it('points out a list never synced or synced more than a day ago', () => {
    const now = '2026-03-02T12:00:00Z';
    expect(isStaleList(undefined, now)).toBe(true);
    expect(isStaleList('2026-03-01T11:59:00Z', now)).toBe(true);
    expect(isStaleList('2026-03-01T12:30:00Z', now)).toBe(false);
  });
});
