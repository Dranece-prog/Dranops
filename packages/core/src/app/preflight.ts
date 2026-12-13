import { holdsCode } from '../domain/ticket.js';

/** A branch of the repository, as the local and the origin copies. */
export interface BranchInfo {
  readonly name: string;
  readonly local: boolean;
  readonly remote: boolean;
  /** Commits the local branch is behind its remote copy, when it has one. */
  readonly behind?: number;
}

/** What git says about a repository; gathered by the adapter, decided on here. */
export interface GitState {
  /** The checked-out branch; undefined when HEAD is detached. */
  readonly current?: string;
  /** Files with uncommitted changes that git tracks. */
  readonly tracked: number;
  readonly untracked: number;
  readonly baseBranch?: string;
  readonly hasRemote: boolean;
  readonly branches: readonly BranchInfo[];
  /** When origin was last fetched into this repository; undefined when never. */
  readonly fetchedAt?: string;
  /** The repository's other worktrees (not the project folder), with their branch. */
  readonly worktrees?: readonly { readonly path: string; readonly branch?: string }[];
  /**
   * Branches whose every copy is merged into the base branch and has moved
   * since: work that is done. A branch still at the base's commit is not in it.
   */
  readonly merged?: readonly string[];
}

export const BRANCH_TYPES = ['feat', 'fix', 'chore', 'docs', 'refactor', 'test'] as const;

export type BranchType = (typeof BRANCH_TYPES)[number];

const SLUG_MAX = 40;

/** A title as a branch-name part: lower-case letters and digits joined by dashes, at most 40. */
export function branchSlug(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= SLUG_MAX) return slug;
  let cut = slug.slice(0, SLUG_MAX);
  // Cut at a word boundary unless the first word alone is too long.
  if (slug[SLUG_MAX] !== '-') {
    const boundary = cut.lastIndexOf('-');
    if (boundary > 0) cut = cut.slice(0, boundary);
  }
  return cut.replace(/-+$/, '');
}

/** `<type>/<CODE>_<short-name>`; just `<type>/<CODE>` when the title gives nothing usable. */
export function branchName(code: string, title: string, type = 'feat'): string {
  const slug = branchSlug(title);
  return `${type}/${code}${slug === '' ? '' : `_${slug}`}`;
}

/** The part of git's ref-name rules that matters for a branch. */
export function isValidBranchName(name: string): boolean {
  if (name === '' || name === '@' || name === 'HEAD') return false;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code <= 32 || code === 127) return false;
  }
  if (/[~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) {
    return false;
  }
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
}

/** Branches whose name holds exactly this ticket code (`API-1` is not in `API-12`). */
export function ticketBranches(code: string, branches: readonly BranchInfo[]): BranchInfo[] {
  return branches.filter((b) => holdsCode(b.name, code));
}

/**
 * The branches of a ticket worth joining: not merged into the base yet, and
 * not the branch of a pull request closed unmerged (`exclude`).
 */
export function branchSuggestions(
  code: string,
  state: Pick<GitState, 'branches' | 'merged' | 'baseBranch'>,
  exclude: readonly string[] = [],
  /** A GitHub issue's number: GitHub names the branch it makes `<number>-<title>`. */
  issueNumber?: string,
): BranchInfo[] {
  const done = new Set([...(state.merged ?? []), ...exclude]);
  return state.branches.filter(
    (b) =>
      (holdsCode(b.name, code) ||
        (issueNumber !== undefined && b.name.startsWith(`${issueNumber}-`))) &&
      !done.has(b.name) &&
      b.name !== state.baseBranch,
  );
}

/** The name, or the name with `-2`, `-3`… when a branch of that name exists already. */
export function freeBranchName(name: string, branches: readonly BranchInfo[]): string {
  const taken = new Set(branches.map((b) => b.name));
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name}-${String(n)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type BranchPlan =
  | { readonly mode: 'stay' }
  | { readonly mode: 'create'; readonly name: string; readonly from: string }
  | { readonly mode: 'join'; readonly name: string; readonly remoteOnly: boolean }
  /** A worktree on no branch, at `from`: only for a worktree. */
  | { readonly mode: 'detached'; readonly from: string };

/** What can be done in a new worktree. */
export type WorktreePlan = Exclude<BranchPlan, { mode: 'stay' }>;

/** What can be done in the project folder. */
export type SwitchPlan = Extract<BranchPlan, { mode: 'create' | 'join' }>;

export interface PreflightRequest {
  readonly code?: string;
  readonly title?: string;
  readonly type?: string;
  /** A branch chosen by the user: joined if it exists, created if not. */
  readonly branch?: string;
  readonly noBranch?: boolean;
  /**
   * The work goes to a new worktree: the project folder is not touched, so its
   * uncommitted changes do not matter, and there is always something to create.
   */
  readonly worktree?: boolean;
  /** Branches not to suggest: those of pull requests closed unmerged. */
  readonly exclude?: readonly string[];
  /** The GitHub issue's number, when the project's repository is the issue's. */
  readonly issueNumber?: string;
  /**
   * The job only reads the ticket's branch (analyse, test, review): it never
   * creates one, and on a branch another folder holds it gets a worktree at
   * that branch's commit, on no branch.
   */
  readonly readOnly?: boolean;
}

export interface Preflight {
  readonly plan: BranchPlan;
  /** Reasons the start must not go on. */
  readonly blockers: string[];
  readonly warnings: string[];
}

/** A fetch older than this is worth a warning. */
export const FETCH_WARN_MS = 24 * 3600 * 1000;

const DAY_MS = 24 * 3600 * 1000;

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/**
 * What git will refuse or what the user should know before a start, decided from
 * the state alone: nothing is fetched, nothing is changed. A tree with
 * uncommitted changes to tracked files blocks any change of branch.
 */
export function preflight(state: GitState, request: PreflightRequest, nowIso: string): Preflight {
  const stay = { mode: 'stay' } as const;
  const refuse = (...blockers: string[]): Preflight => ({ plan: stay, blockers, warnings: [] });
  if (request.noBranch === true) return { plan: stay, blockers: [], warnings: [] };
  const { branch, code } = request;
  const inWorktree = request.worktree === true;
  if (branch === undefined && code === undefined) {
    // A worktree is made all the same, on no branch, where new work starts.
    const plan: BranchPlan = inWorktree
      ? { mode: 'detached', from: state.baseBranch ?? 'HEAD' }
      : stay;
    return { plan, blockers: [], warnings: [] };
  }

  const readOnly = request.readOnly === true;
  let wanted: { name: string; found?: BranchInfo } | undefined;
  if (branch !== undefined) {
    if (!isValidBranchName(branch)) return refuse(`"${branch}" is not a valid branch name.`);
    const found = state.branches.find((b) => b.name === branch);
    wanted = { name: branch, ...(found ? { found } : {}) };
  } else if (code !== undefined) {
    const existing = branchSuggestions(code, state, request.exclude, request.issueNumber);
    const [only] = existing;
    if (existing.length > 1) {
      const names = existing.map((b) => b.name).join(', ');
      return refuse(
        `Several branches exist for ${code}: ${names}. Choose one with --branch <name>.`,
      );
    }
    if (!only && readOnly) {
      // Nothing to read on a branch of its own: the job looks at the base.
      const plan: BranchPlan = inWorktree
        ? { mode: 'detached', from: state.baseBranch ?? 'HEAD' }
        : stay;
      const on = inWorktree ? (state.baseBranch ?? 'HEAD') : (state.current ?? 'HEAD');
      return {
        plan,
        blockers: [],
        warnings: [`No branch carries ${code} yet: this job looks at ${on}.`],
      };
    }
    wanted = only
      ? { name: only.name, found: only }
      : {
          name: freeBranchName(branchName(code, request.title ?? '', request.type), state.branches),
        };
  }
  if (wanted === undefined) return { plan: stay, blockers: [], warnings: [] };
  if (readOnly && !wanted.found && wanted.name !== state.current) {
    return refuse(
      `${wanted.name} does not exist: a job that only reads a branch does not create one.`,
    );
  }

  const blockers: string[] = [];
  const warnings: string[] = [];
  const behindOf = (name: string): number =>
    state.branches.find((b) => b.name === name)?.behind ?? 0;
  let plan: BranchPlan;
  let target = wanted.name;
  // git checks a branch out in one place only.
  const holder =
    inWorktree && wanted.name === state.current
      ? 'the project folder'
      : state.worktrees?.find((w) => w.branch === wanted.name)?.path;
  if (holder !== undefined) {
    if (readOnly) {
      return {
        plan: { mode: 'detached', from: wanted.name },
        blockers: [],
        warnings: [
          `${wanted.name} is checked out in ${holder}: this job gets a worktree at its last commit, on no branch, and cannot commit on it.`,
        ],
      };
    }
    return refuse(
      `${wanted.name} is checked out in ${holder}: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.`,
    );
  }
  if (!inWorktree && wanted.name === state.current) {
    plan = stay;
  } else if (wanted.found) {
    plan = { mode: 'join', name: wanted.name, remoteOnly: !wanted.found.local };
  } else if (state.baseBranch === undefined) {
    plan = stay;
    blockers.push(
      'The base branch of this project is unknown (no origin/HEAD, no main or master): create the branch yourself, then use --branch <name>, or start with --no-branch.',
    );
  } else {
    plan = { mode: 'create', name: wanted.name, from: state.baseBranch };
    target = state.baseBranch;
  }

  // A worktree leaves the project folder as it is.
  if (plan.mode !== 'stay' && !inWorktree) {
    if (state.tracked > 0) {
      blockers.push(
        `The working tree has ${plural(state.tracked, 'uncommitted change')}: commit or stash them first.`,
      );
    }
    if (state.untracked > 0) {
      warnings.push(
        state.untracked === 1
          ? '1 untracked file stays where it is.'
          : `${String(state.untracked)} untracked files stay where they are.`,
      );
    }
    if (state.current === undefined) warnings.push('HEAD is detached (not on any branch).');
  }
  const behind = behindOf(target);
  if (behind > 0) {
    warnings.push(
      `${target} is ${plural(behind, 'commit')} behind origin (nothing was fetched or pulled).`,
    );
  }
  if (state.hasRemote) {
    if (state.fetchedAt === undefined) {
      warnings.push(
        'The remote was never fetched here: branches that exist only on origin may be missing (dranops fetch <project> refreshes them).',
      );
    } else {
      const age = Date.parse(nowIso) - Date.parse(state.fetchedAt);
      if (age > FETCH_WARN_MS) {
        warnings.push(
          `The last fetch was ${plural(Math.floor(age / DAY_MS), 'day')} ago: branches on origin may be out of date (dranops fetch <project> refreshes them).`,
        );
      }
    }
  }
  return { plan, blockers, warnings };
}
