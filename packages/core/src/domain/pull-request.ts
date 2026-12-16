import type { TrackerService } from './project.js';

export type PullRequestState = 'open' | 'closed' | 'merged';

/** A pull request of a project's GitHub repository, as last synced. */
export interface PullRequest {
  readonly projectId: string;
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestState;
  /** The branch it would merge (`headRefName`). */
  readonly branch: string;
  readonly draft: boolean;
  readonly url: string;
  readonly updatedAt: string;
  /** The addresses of the issues it closes when merged ("Fixes #12"). */
  readonly closes?: readonly string[];
}

/** When a project's tickets and pull requests were last read from GitHub, and how it went. */
export interface TicketSync {
  readonly projectId: string;
  /** The last sync that worked; undefined until one has. */
  readonly syncedAt?: string;
  /** Why the last attempt failed, and when; cleared by a sync that works. */
  readonly failure?: { readonly at: string; readonly reason: string };
  /** The GitHub login that read them, for `assignee:@me`. */
  readonly login?: string;
  /** Set for a read of Linear or Asana; absent for GitHub's. */
  readonly source?: TrackerService;
}
