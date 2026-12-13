// Tickets, branches and pull requests linked by the ticket code they carry.
// A branch carries it in its name, in any case; a pull request in its branch
// or, upper-case, in its title.

import type { PullRequest } from '../domain/pull-request.js';
import { detectCodes, holdsCode, type Ticket } from '../domain/ticket.js';
import type { BranchInfo } from './preflight.js';

/** The branches of one project's repository, as git listed them. */
export interface ProjectBranches {
  readonly projectId: string;
  readonly branches: readonly BranchInfo[];
  /** Never linked, never listed as without a ticket. */
  readonly baseBranch?: string;
}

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

const pullHolds = (pull: PullRequest, code: string): boolean =>
  holdsCode(pull.branch, code) || detectCodes(pull.title).includes(code.toUpperCase());

function branchKnown(pull: PullRequest, repos: readonly ProjectBranches[]): boolean {
  const repo = repos.find((r) => r.projectId === pull.projectId);
  return repo?.branches.some((b) => b.name === pull.branch) === true;
}

/**
 * The branches and pull requests of a ticket, in every repository given (a
 * code names one ticket, wherever the branch was made).
 */
export function ticketLinks(
  ticket: Pick<Ticket, 'ref'>,
  repos: readonly ProjectBranches[],
  pulls: readonly PullRequest[],
): TicketLinks {
  const code = ticket.ref.id;
  const branches: LinkedBranch[] = [];
  for (const repo of repos) {
    for (const b of repo.branches) {
      if (b.name === repo.baseBranch || !holdsCode(b.name, code)) continue;
      branches.push({ projectId: repo.projectId, name: b.name, local: b.local, remote: b.remote });
    }
  }
  const linked = pulls
    .filter((p) => pullHolds(p, code))
    .map((p) => ({ ...p, branchKnown: branchKnown(p, repos) }));
  return { branches, pulls: linked };
}

/** Branches that name no known ticket, base branches left out, and such pull requests. */
export function unlinked(
  tickets: readonly Pick<Ticket, 'ref'>[],
  repos: readonly ProjectBranches[],
  pulls: readonly PullRequest[],
): TicketLinks {
  const codes = tickets.map((t) => t.ref.id);
  const branches: LinkedBranch[] = [];
  for (const repo of repos) {
    for (const b of repo.branches) {
      if (b.name === repo.baseBranch || codes.some((c) => holdsCode(b.name, c))) continue;
      branches.push({ projectId: repo.projectId, name: b.name, local: b.local, remote: b.remote });
    }
  }
  const lone = pulls
    .filter((p) => !codes.some((c) => pullHolds(p, c)))
    .map((p) => ({ ...p, branchKnown: branchKnown(p, repos) }));
  return { branches, pulls: lone };
}
