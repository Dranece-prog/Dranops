// The filter of a ticket list, as the user types it: `state:open label:bug
// -assignee:@me login`. Every rule must hold; a leading `-` turns a rule
// around. What it hides is counted, so the list can say so.

import { TICKET_SOURCES, type Ticket } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';

export const FILTER_KEYS = ['state', 'label', 'assignee', 'milestone', 'source'] as const;

export type FilterKey = (typeof FILTER_KEYS)[number];

export interface FilterRule {
  /** `text` matches the ticket's id and title. */
  readonly key: FilterKey | 'text';
  readonly value: string;
  readonly negated: boolean;
}

/** The filter of a list nobody filtered yet. */
export const DEFAULT_TICKET_FILTER = 'state:open';

/** `cycle:` is another name for `milestone:`, the cycle of a GitHub issue. */
const ALIASES: Readonly<Record<string, FilterKey>> = { cycle: 'milestone' };

/** Words, keeping double-quoted parts together: `label:"good first issue"`. */
function words(text: string): Result<string[]> {
  const found: string[] = [];
  let current = '';
  let quoted = false;
  let started = false;
  for (const char of text) {
    if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && /\s/.test(char)) {
      if (started) found.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (quoted) return fail('A quote is not closed.');
  if (started) found.push(current);
  return ok(found);
}

export function parseTicketFilter(text: string): Result<FilterRule[]> {
  const split = words(text);
  if (!split.ok) return split;
  const rules: FilterRule[] = [];
  for (const word of split.value) {
    const negated = word.startsWith('-') && word.length > 1;
    const body = negated ? word.slice(1) : word;
    const colon = body.indexOf(':');
    const name = colon > 0 ? body.slice(0, colon).toLowerCase() : '';
    const key = ALIASES[name] ?? FILTER_KEYS.find((k) => k === name);
    if (key === undefined) {
      if (colon > 0) return fail(`Unknown filter "${name}:" (${FILTER_KEYS.join(', ')}).`);
      rules.push({ key: 'text', value: body, negated });
      continue;
    }
    const value = body.slice(colon + 1);
    if (value === '') return fail(`"${name}:" needs a value.`);
    if (key === 'state' && !['open', 'closed', 'all'].includes(value.toLowerCase())) {
      return fail('state: is open, closed or all.');
    }
    if (key === 'source' && !(TICKET_SOURCES as readonly string[]).includes(value.toLowerCase())) {
      return fail(`source: is ${TICKET_SOURCES.join(', ')}.`);
    }
    rules.push({ key, value, negated });
  }
  return ok(rules);
}

/** Case-insensitive; `*` stands for any value, so `-assignee:*` keeps the unassigned. */
function inList(list: readonly string[] | undefined, value: string): boolean {
  if (value === '*') return (list ?? []).length > 0;
  const wanted = value.toLowerCase();
  return (list ?? []).some((item) => item.toLowerCase() === wanted);
}

/** What a filter looks at: a ticket, or the window's view of one. */
export type FilterableTicket = Pick<
  Ticket,
  'ref' | 'title' | 'state' | 'labels' | 'assignees' | 'milestone'
>;

function holds(ticket: FilterableTicket, rule: FilterRule, login: string | undefined): boolean {
  const value = rule.value;
  switch (rule.key) {
    case 'state':
      return value.toLowerCase() === 'all' || ticket.state === value.toLowerCase();
    case 'source':
      return ticket.ref.source === value.toLowerCase();
    case 'label':
      return inList(ticket.labels, value);
    case 'assignee': {
      // Without a known login, `@me` is nobody.
      if (value.toLowerCase() === '@me') {
        return login !== undefined && inList(ticket.assignees, login);
      }
      return inList(ticket.assignees, value);
    }
    case 'milestone':
      return inList(ticket.milestone === undefined ? [] : [ticket.milestone], value);
    case 'text': {
      const lower = value.toLowerCase();
      return (
        ticket.ref.id.toLowerCase().includes(lower) || ticket.title.toLowerCase().includes(lower)
      );
    }
  }
}

export interface FilteredTickets<T extends FilterableTicket = Ticket> {
  readonly shown: T[];
  /** Tickets the rules left out. */
  readonly hidden: number;
}

/**
 * The tickets every rule lets through, in the given order. `login` is the
 * GitHub login `assignee:@me` stands for.
 */
export function filterTickets<T extends FilterableTicket>(
  tickets: readonly T[],
  rules: readonly FilterRule[],
  login?: string,
): FilteredTickets<T> {
  const shown = tickets.filter((ticket) =>
    rules.every((rule) => holds(ticket, rule, login) !== rule.negated),
  );
  return { shown, hidden: tickets.length - shown.length };
}

/** A filter remembered for a list: `*` for all projects, else a project id. */
export interface TicketFilterSetting {
  readonly scope: string;
  readonly text: string;
}

export const ALL_PROJECTS_SCOPE = '*';

/** The filter remembered for a list, else the default one. */
export function rememberedFilter(settings: readonly TicketFilterSetting[], scope: string): string {
  return settings.find((s) => s.scope === scope)?.text ?? DEFAULT_TICKET_FILTER;
}

/** The settings with this list's filter set; the default is not stored. */
export function rememberFilter(
  settings: readonly TicketFilterSetting[],
  scope: string,
  text: string,
): TicketFilterSetting[] {
  const others = settings.filter((s) => s.scope !== scope);
  const trimmed = text.trim();
  return trimmed === DEFAULT_TICKET_FILTER ? others : [...others, { scope, text: trimmed }];
}

/** A list older than this is shown as such. */
export const STALE_LIST_MS = 24 * 3600 * 1000;

/** Whether a list synced at `syncedAt` is old enough to be pointed out. */
export function isStaleList(syncedAt: string | undefined, now: string): boolean {
  if (syncedAt === undefined) return true;
  return Date.parse(now) - Date.parse(syncedAt) > STALE_LIST_MS;
}
