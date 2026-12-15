/** What a card proposes: a start, an agent definition, a ticket sync, a service or a command. */
export const CARD_KINDS = ['dispatch', 'agent', 'sync', 'workflow', 'service', 'command'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export const CARD_STATES = ['waiting', 'approved', 'rejected'] as const;
export type CardState = (typeof CARD_STATES)[number];

/** A proposal from an agent, waiting for the user's decision; nothing happens before it. */
export interface Card {
  readonly id: string;
  readonly kind: CardKind;
  readonly state: CardState;
  readonly createdAt: string;
  readonly decidedAt?: string;
  /** The instance whose session proposed it, when known. */
  readonly instanceId?: string;
  /** Why, as the agent wrote it, for the user who decides. */
  readonly reason: string;
  /** The tool's arguments, checked against its schema, the reason apart. */
  readonly proposal: Readonly<Record<string, string | readonly string[]>>;
  /** What was done, once decided. */
  readonly outcome?: string;
}
