// Tickets, branches and pull requests linked by the ticket code they carry.
// A branch carries it in its name, in any case; a pull request in its branch
// or, upper-case, in its title. A GitHub issue is also linked GitHub's way: the
// branch GitHub makes for it (`12-short-name`) in its repository, and a pull
// request that closes it.

import type { PullRequest } from '../domain/pull-request.js';
import { detectCodes, holdsCode, type Ticket } from '../domain/ticket.js';
import type { BranchInfo } from './preflight.js';

/** The branches of one project's repository, as git listed them. */
export interface ProjectBranches {
  readonly projectId: string;
  readonly branches: readonly BranchInfo[];
  /** Never linked, never listed as without a ticket. */
  readonly baseBranch?: string;
  /** The GitHub repository the project takes issues from (`owner/name`). */
  readonly github?: string;
}

/** What links need of a ticket. */
export type LinkableTicket = Pick<Ticket, 'ref'> & Partial<Pick<Ticket, 'url'>>;

export interface LinkedBranch {
  readonly projectId: string;
  readonly name: string;
  readonly local: boolean;
  /** On origin, as last fetched. */
  readonly remote: boolean;
}

export interface LinkedPull extends PullRequest {
  /** Whether its branch is among the repository's branches (deleted after a merge, or a fork's). */
  readonly branchKnown: boolean;
}

export interface TicketLinks {
  readonly branches: LinkedBranch[];
  readonly pulls: LinkedPull[];
}

const ISSUE_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/;

/** The repository and number of a GitHub issue, from its address. */
function issueOf(ticket: LinkableTicket): { repo: string; number: string } | undefined {
  if (ticket.ref.source !== 'github' || ticket.url === undefined) return undefined;
  const m = ISSUE_URL.exec(ticket.url);
  return m?.[1] !== undefined && m[2] !== undefined ? { repo: m[1], number: m[2] } : undefined;
}

function branchHolds(ticket: LinkableTicket, repo: ProjectBranches, name: string): boolean {
  if (holdsCode(name, ticket.ref.id)) return true;
  const issue = issueOf(ticket);
  return issue !== undefined && repo.github === issue.repo && name.startsWith(`${issue.number}-`);
}

const pullHolds = (pull: PullRequest, ticket: LinkableTicket): boolean => {
  const code = ticket.ref.id;
  return (
    holdsCode(pull.branch, code) ||
    detectCodes(pull.title).includes(code.toUpperCase()) ||
    (ticket.url !== undefined && pull.closes?.includes(ticket.url) === true)
  );
};

function branchKnown(pull: PullRequest, repos: readonly ProjectBranches[]): boolean {
  const repo = repos.find((r) => r.projectId === pull.projectId);
  return repo?.branches.some((b) => b.name === pull.branch) === true;
}

/**
 * The branches and pull requests of a ticket, in every repository given (a
 * code names one ticket, wherever the branch was made).
 */
export function ticketLinks(
  ticket: LinkableTicket,
  repos: readonly ProjectBranches[],
  pulls: readonly PullRequest[],
): TicketLinks {
  const branches: LinkedBranch[] = [];
  for (const repo of repos) {
    for (const b of repo.branches) {
      if (b.name === repo.baseBranch || !branchHolds(ticket, repo, b.name)) continue;
      branches.push({ projectId: repo.projectId, name: b.name, local: b.local, remote: b.remote });
    }
  }
  const linked = pulls
    .filter((p) => pullHolds(p, ticket))
    .map((p) => ({ ...p, branchKnown: branchKnown(p, repos) }));
  return { branches, pulls: linked };
}

/** Branches that name no known ticket, base branches left out, and such pull requests. */
export function unlinked(
  tickets: readonly LinkableTicket[],
  repos: readonly ProjectBranches[],
  pulls: readonly PullRequest[],
): TicketLinks {
  const branches: LinkedBranch[] = [];
  for (const repo of repos) {
    for (const b of repo.branches) {
      if (b.name === repo.baseBranch || tickets.some((t) => branchHolds(t, repo, b.name))) {
        continue;
      }
      branches.push({ projectId: repo.projectId, name: b.name, local: b.local, remote: b.remote });
    }
  }
  const lone = pulls
    .filter((p) => !tickets.some((t) => pullHolds(p, t)))
    .map((p) => ({ ...p, branchKnown: branchKnown(p, repos) }));
  return { branches, pulls: lone };
}
