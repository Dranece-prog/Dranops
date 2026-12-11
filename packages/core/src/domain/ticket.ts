/** Identifies a ticket in its source. Only local tickets exist in v1. */
export interface TicketRef {
  readonly source: 'local';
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
