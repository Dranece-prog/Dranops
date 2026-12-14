/** A note on a ticket or an instance, that later sessions and the user can read. */
export interface Note {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string;
  readonly author: 'agent' | 'user';
  readonly instanceId?: string;
  readonly ticket?: string;
  /** The instance whose session the note is for: a master's child. */
  readonly to?: string;
  /** The instance that sent it: the master. */
  readonly from?: string;
  /** When it reached the session it is for. */
  readonly deliveredAt?: string;
}
