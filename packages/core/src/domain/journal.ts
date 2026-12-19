/** Something the user wrote in the journal for a day: a reminder or a meeting, to tick off. */
export interface JournalEntry {
  readonly id: string;
  /** `YYYY-MM-DD`, in the user's time zone. */
  readonly day: string;
  readonly kind: JournalEntryKind;
  readonly text: string;
  readonly createdAt: string;
  /** Set once ticked off. */
  readonly doneAt?: string;
}

export const JOURNAL_ENTRY_KINDS = ['reminder', 'meeting'] as const;
export type JournalEntryKind = (typeof JOURNAL_ENTRY_KINDS)[number];

export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
