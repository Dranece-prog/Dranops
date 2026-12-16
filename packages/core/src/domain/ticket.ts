export const TICKET_SOURCES = ['local', 'github', 'linear', 'asana'] as const;

/** Where a ticket lives: in Dranops' own store, a project's GitHub issues, Linear or Asana. */
export type TicketSourceKind = (typeof TICKET_SOURCES)[number];

/**
 * Identifies a ticket. A local ticket is `<project key>-<n>`; a GitHub issue is
 * `<repository key>-<issue number>`, the repository key being chosen when the
 * project is linked to GitHub. A Linear issue keeps its own id; an Asana task is
 * `<key>-<n>`, numbered by Dranops. Keys never repeat, so an id names one ticket.
 */
export interface TicketRef {
  readonly source: TicketSourceKind;
  readonly id: string;
}

export type TicketState = 'open' | 'closed';

export interface Ticket {
  readonly ref: TicketRef;
  readonly title: string;
  readonly body: string;
  readonly state: TicketState;
  /** A ticket may span several projects; the first one is its home project. */
  readonly projectIds: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  /** What the source tells beyond the above; local tickets have none of it. */
  readonly labels?: readonly string[];
  readonly assignees?: readonly string[];
  /** A GitHub milestone, used as the ticket's cycle. */
  readonly milestone?: string;
  readonly url?: string;
  /** Linear and Asana: the ticket's id in the service (an Asana task's number there). */
  readonly externalId?: string;
}

export const TICKET_CODE_PATTERN = /^([A-Z]{2,10})-(\d+)$/;

/** Next local ticket id for a project key: one more than the highest used, never reused. */
export function nextLocalTicketId(key: string, existing: readonly Ticket[]): string {
  let highest = 0;
  for (const ticket of existing) {
    const match = TICKET_CODE_PATTERN.exec(ticket.ref.id);
    if (match?.[1] === key && match[2] !== undefined) {
      highest = Math.max(highest, Number(match[2]));
    }
  }
  return `${key}-${String(highest + 1)}`;
}

/** The key part of a ticket id (`API` in `API-12`). */
export function ticketKey(id: string): string | undefined {
  return TICKET_CODE_PATTERN.exec(id)?.[1];
}

const CODE_IN_TEXT = /(?<![A-Za-z0-9])([A-Z]{2,10}-\d+)(?![A-Za-z0-9])/g;

/**
 * Ticket codes written in a branch name or a pull request title, in order, each
 * once. Only upper-case codes count: `feat/add-12` names no ticket.
 */
export function detectCodes(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(CODE_IN_TEXT)) {
    const code = match[1];
    if (code !== undefined && !found.includes(code)) found.push(code);
  }
  return found;
}

/**
 * Whether a branch name or a title holds exactly this ticket code, in any case
 * (`API-1` is not in `API-12`). Dranops writes codes upper-case; people may not.
 */
export function holdsCode(text: string, code: string): boolean {
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i').test(text);
}
