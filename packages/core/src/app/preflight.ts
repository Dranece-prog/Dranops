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
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
  return branches.filter((b) => pattern.test(b.name));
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

  let wanted: { name: string; found?: BranchInfo } | undefined;
  if (branch !== undefined) {
    if (!isValidBranchName(branch)) return refuse(`"${branch}" is not a valid branch name.`);
    const found = state.branches.find((b) => b.name === branch);
    wanted = { name: branch, ...(found ? { found } : {}) };
  } else if (code !== undefined) {
    const existing = ticketBranches(code, state.branches);
    const [only] = existing;
    if (existing.length > 1) {
      const names = existing.map((b) => b.name).join(', ');
      return refuse(
        `Several branches exist for ${code}: ${names}. Choose one with --branch <name>.`,
      );
    }
    wanted = only
      ? { name: only.name, found: only }
      : { name: branchName(code, request.title ?? '', request.type) };
  }
  if (wanted === undefined) return { plan: stay, blockers: [], warnings: [] };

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
    return refuse(
      `${wanted.name} is checked out in ${holder}: git cannot check it out twice. Choose another with --branch <name>.`,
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
