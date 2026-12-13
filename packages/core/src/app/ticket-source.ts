import type { Ticket, TicketSourceKind, TicketState } from '../domain/ticket.js';
import type { Result } from '../result.js';

/** What a sync brought back. */
export interface SyncReport {
  readonly tickets: number;
  readonly pullRequests: number;
  /** Things the user should know: a list cut at its limit, a side that failed first. */
  readonly warnings: readonly string[];
}

/**
 * Where tickets come from. Reading never touches the network: `list` and `get`
 * give what is stored, and only `sync` reads the source again. A source that
 * cannot write leaves the optional calls out.
 */
export interface TicketSource {
  readonly kind: TicketSourceKind;
  list(): Promise<Result<Ticket[]>>;
  get(id: string): Promise<Result<Ticket | undefined>>;
  /** Reads the source again and stores what it holds; absent where nothing is remote. */
  sync?(): Promise<Result<SyncReport>>;
  /** Adds a comment to the ticket in its source. */
  comment?(id: string, text: string): Promise<Result<void>>;
  /** Opens or closes the ticket in its source, and returns it as stored after. */
  setState?(id: string, state: TicketState): Promise<Result<Ticket>>;
}
