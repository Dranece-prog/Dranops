/** A note on a ticket or an instance, that later sessions and the user can read. */
export interface Note {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string;
  readonly author: 'agent' | 'user';
  readonly instanceId?: string;
  readonly ticket?: string;
}
