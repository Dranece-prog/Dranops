import { describe, expect, it } from 'vitest';

import {
  branchName,
  branchSlug,
  branchSuggestions,
  freeBranchName,
  isValidBranchName,
  preflight,
  ticketBranches,
  type BranchInfo,
  type GitState,
} from './preflight.js';

const NOW = '2026-01-10T12:00:00.000Z';
const main: BranchInfo = { name: 'main', local: true, remote: true, behind: 0 };

type Override = { [K in keyof GitState]?: GitState[K] | undefined };

/** A clean repository on main; an override of undefined removes the field. */
function state(extra: Override = {}): GitState {
  const merged = {
    current: 'main',
    tracked: 0,
    untracked: 0,
    baseBranch: 'main',
    hasRemote: true,
    branches: [main],
    fetchedAt: '2026-01-10T11:00:00.000Z',
    ...extra,
  };
  const defined = Object.entries(merged).filter(([, value]) => value !== undefined);
  return Object.fromEntries(defined) as unknown as GitState;
}

const local = (name: string, behind = 0): BranchInfo => ({
  name,
  local: true,
  remote: false,
  behind,
});
const remoteOnly = (name: string): BranchInfo => ({ name, local: false, remote: true });
const request = { code: 'API-1', title: 'Rate limit' };

describe('branchSlug', () => {
  it.each([
    ['Rate limit', 'rate-limit'],
    ['Éviter les accents : déjà vu', 'eviter-les-accents-deja-vu'],
    ['  --Spaces   and---dashes--  ', 'spaces-and-dashes'],
    ['Fix a~b^c:d?e*f[g\\h..i@{j}.lock', 'fix-a-b-c-d-e-f-g-h-i-j-lock'],
    ['日本語 !!!', ''],
    [
      'Implement a very long ticket title that goes on and on forever',
      'implement-a-very-long-ticket-title-that',
    ],
    [
      'Supercalifragilisticexpialidocious-and-more-and-more-words',
      'supercalifragilisticexpialidocious-and',
    ],
  ])('%s → %s', (title, slug) => {
    expect(branchSlug(title)).toBe(slug);
  });

  it('cuts a single huge word rather than keeping it whole', () => {
    expect(branchSlug('x'.repeat(100))).toBe('x'.repeat(40));
  });
});

describe('branchName', () => {
  it('is <type>/<CODE>_<short-name>', () => {
    expect(branchName('API-12', 'Rate limit')).toBe('feat/API-12_rate-limit');
    expect(branchName('API-12', 'Rate limit', 'fix')).toBe('fix/API-12_rate-limit');
  });

  it('keeps only the code when the title has nothing usable', () => {
    expect(branchName('API-12', '日本語')).toBe('feat/API-12');
  });

  it('always gives a name git accepts', () => {
    for (const title of ['a~b', '..', '.lock', '@{', 'x/y', '-rf', '']) {
      expect(isValidBranchName(branchName('API-1', title))).toBe(true);
    }
  });
});

describe('isValidBranchName', () => {
  it.each(['feat/API-1_x', 'main', 'a.b', 'release/1.2'])('accepts %s', (name) => {
    expect(isValidBranchName(name)).toBe(true);
  });

  it.each([
    '',
    'a b',
    'a..b',
    'a~b',
    'a^b',
    'a:b',
    'a?b',
    'a*b',
    'a[b',
    'a\\b',
    '-a',
    '/a',
    'a/',
    'a//b',
    'a.lock',
    'a/.b',
    'a@{b',
    '@',
    'a.',
    'HEAD',
    'a\tb',
  ])('refuses %j', (name) => {
    expect(isValidBranchName(name)).toBe(false);
  });
});

describe('ticketBranches', () => {
  it('finds the branches naming exactly this ticket', () => {
    const all = ['feat/API-1_x', 'feat/API-12_y', 'api-1-fix', 'MYAPI-1', 'main', 'API-1'].map(
      local,
    );
    expect(ticketBranches('API-1', all).map((b) => b.name)).toEqual([
      'feat/API-1_x',
      'api-1-fix',
      'API-1',
    ]);
  });
});

describe('preflight', () => {
  it('creates the ticket branch from the base branch on a clean tree', () => {
    expect(preflight(state(), request, NOW)).toEqual({
      plan: { mode: 'create', name: 'feat/API-1_rate-limit', from: 'main' },
      blockers: [],
      warnings: [],
    });
  });

  it('uses the branch type asked for', () => {
    expect(preflight(state(), { ...request, type: 'fix' }, NOW).plan).toMatchObject({
      name: 'fix/API-1_rate-limit',
    });
  });

  it('joins a local branch that already exists for the ticket', () => {
    const result = preflight(state({ branches: [main, local('feat/API-1_old')] }), request, NOW);
    expect(result.plan).toEqual({ mode: 'join', name: 'feat/API-1_old', remoteOnly: false });
    expect(result.blockers).toEqual([]);
  });

  it('joins a branch that exists only on origin', () => {
    const result = preflight(
      state({ branches: [main, remoteOnly('feat/API-1_remote')] }),
      request,
      NOW,
    );
    expect(result.plan).toEqual({ mode: 'join', name: 'feat/API-1_remote', remoteOnly: true });
  });

  it('prefers the local copy of a branch that exists in both places', () => {
    const both: BranchInfo = { name: 'feat/API-1_x', local: true, remote: true, behind: 0 };
    expect(preflight(state({ branches: [main, both] }), request, NOW).plan).toEqual({
      mode: 'join',
      name: 'feat/API-1_x',
      remoteOnly: false,
    });
  });

  it('asks to choose when several branches exist for the ticket', () => {
    const result = preflight(
      state({ branches: [main, local('feat/API-1_a'), remoteOnly('fix/API-1_b')] }),
      request,
      NOW,
    );
    expect(result.plan).toEqual({ mode: 'stay' });
    expect(result.blockers).toEqual([
      'Several branches exist for API-1: feat/API-1_a, fix/API-1_b. Choose one with --branch <name>.',
    ]);
  });

  it('follows --branch: joins it when it exists, creates it when it does not', () => {
    const existing = state({ branches: [main, local('feat/API-1_a'), local('feat/API-1_b')] });
    expect(preflight(existing, { ...request, branch: 'feat/API-1_b' }, NOW).plan).toEqual({
      mode: 'join',
      name: 'feat/API-1_b',
      remoteOnly: false,
    });
    expect(preflight(state(), { ...request, branch: 'my/branch' }, NOW).plan).toEqual({
      mode: 'create',
      name: 'my/branch',
      from: 'main',
    });
  });

  it('works without a ticket when a branch is asked for, and stays otherwise', () => {
    expect(preflight(state(), { branch: 'wip' }, NOW).plan).toMatchObject({ mode: 'create' });
    expect(preflight(state({ tracked: 3 }), {}, NOW)).toEqual({
      plan: { mode: 'stay' },
      blockers: [],
      warnings: [],
    });
  });

  it('refuses a branch name git would refuse', () => {
    const result = preflight(state(), { ...request, branch: 'a b' }, NOW);
    expect(result.blockers).toEqual(['"a b" is not a valid branch name.']);
    expect(result.plan).toEqual({ mode: 'stay' });
  });

  it('stays where it is with --no-branch, even on a dirty tree', () => {
    expect(preflight(state({ tracked: 5 }), { ...request, noBranch: true }, NOW)).toEqual({
      plan: { mode: 'stay' },
      blockers: [],
      warnings: [],
    });
  });

  it('blocks on uncommitted changes to tracked files', () => {
    expect(preflight(state({ tracked: 2 }), request, NOW).blockers).toEqual([
      'The working tree has 2 uncommitted changes: commit or stash them first.',
    ]);
    expect(preflight(state({ tracked: 1 }), request, NOW).blockers).toEqual([
      'The working tree has 1 uncommitted change: commit or stash them first.',
    ]);
  });

  it('only warns about untracked files', () => {
    const result = preflight(state({ untracked: 3 }), request, NOW);
    expect(result.blockers).toEqual([]);
    expect(result.warnings).toEqual(['3 untracked files stay where they are.']);
    expect(preflight(state({ untracked: 1 }), request, NOW).warnings).toEqual([
      '1 untracked file stays where it is.',
    ]);
  });

  it('does not block a dirty tree when already on the right branch', () => {
    const here = state({
      current: 'feat/API-1_old',
      tracked: 4,
      branches: [main, local('feat/API-1_old')],
    });
    const result = preflight(here, request, NOW);
    expect(result.plan).toEqual({ mode: 'stay' });
    expect(result.blockers).toEqual([]);
  });

  it('warns when the branch to join, or the base, is behind origin', () => {
    const behind = state({ branches: [main, local('feat/API-1_old', 3)] });
    expect(preflight(behind, request, NOW).warnings).toEqual([
      'feat/API-1_old is 3 commits behind origin (nothing was fetched or pulled).',
    ]);
    const baseBehind = state({ branches: [{ ...main, behind: 1 }] });
    expect(preflight(baseBehind, request, NOW).warnings).toEqual([
      'main is 1 commit behind origin (nothing was fetched or pulled).',
    ]);
  });

  it('says how old the last fetch is, never fetching itself', () => {
    expect(preflight(state({ fetchedAt: undefined }), request, NOW).warnings).toEqual([
      'The remote was never fetched here: branches that exist only on origin may be missing (dranops fetch <project> refreshes them).',
    ]);
    expect(
      preflight(state({ fetchedAt: '2026-01-09T11:00:00.000Z' }), request, NOW).warnings,
    ).toEqual([
      'The last fetch was 1 day ago: branches on origin may be out of date (dranops fetch <project> refreshes them).',
    ]);
    expect(
      preflight(state({ fetchedAt: '2026-01-07T12:00:00.000Z' }), request, NOW).warnings,
    ).toEqual([
      'The last fetch was 3 days ago: branches on origin may be out of date (dranops fetch <project> refreshes them).',
    ]);
    expect(
      preflight(state({ fetchedAt: '2026-01-09T13:00:00.000Z' }), request, NOW).warnings,
    ).toEqual([]);
  });

  it('has nothing to say about fetching when there is no remote', () => {
    const none = state({
      hasRemote: false,
      fetchedAt: undefined,
      branches: [{ ...main, remote: false }],
    });
    expect(preflight(none, request, NOW).warnings).toEqual([]);
  });

  it('cannot create a branch without a base', () => {
    const result = preflight(state({ baseBranch: undefined }), request, NOW);
    expect(result.blockers).toEqual([
      'The base branch of this project is unknown (no origin/HEAD, no main or master): create the branch yourself, then use --branch <name>, or start with --no-branch.',
    ]);
  });

  it('notes a detached HEAD when it is about to change', () => {
    expect(preflight(state({ current: undefined }), request, NOW).warnings).toEqual([
      'HEAD is detached (not on any branch).',
    ]);
  });
});

describe('branch suggestions', () => {
  const branches = [
    main,
    local('feat/API-1_rate-limit'),
    remoteOnly('fix/API-1-retry'),
    local('feat/API-1_old'),
  ];

  it('leaves out branches merged into the base and those of a pull request closed unmerged', () => {
    const found = branchSuggestions(
      'API-1',
      { branches, merged: ['feat/API-1_old'], baseBranch: 'main' },
      ['fix/API-1-retry'],
    );
    expect(found.map((b) => b.name)).toEqual(['feat/API-1_rate-limit']);
  });

  it('joins the only branch left, rather than asking to choose', () => {
    const result = preflight(
      state({ branches, merged: ['feat/API-1_old'] }),
      { ...request, exclude: ['fix/API-1-retry'] },
      NOW,
    );
    expect(result.plan).toEqual({ mode: 'join', name: 'feat/API-1_rate-limit', remoteOnly: false });
  });

  it('creates a new branch when the only one is merged, under a name not taken', () => {
    const done = local('feat/API-1_rate-limit');
    const result = preflight(state({ branches: [main, done], merged: [done.name] }), request, NOW);
    expect(result.plan).toEqual({ mode: 'create', name: 'feat/API-1_rate-limit-2', from: 'main' });
  });

  it('also offers the branch GitHub made for the issue, when given its number', () => {
    const made = remoteOnly('12-empty-list');
    expect(
      branchSuggestions(
        'GH-12',
        { branches: [main, made, local('120-x')], baseBranch: 'main' },
        [],
        '12',
      ).map((b) => b.name),
    ).toEqual(['12-empty-list']);
    const result = preflight(
      state({ branches: [main, made] }),
      { code: 'GH-12', title: 'Empty list', issueNumber: '12' },
      NOW,
    );
    expect(result.plan).toEqual({ mode: 'join', name: '12-empty-list', remoteOnly: true });
  });

  it('finds a free name', () => {
    expect(freeBranchName('feat/x', [local('feat/x'), local('feat/x-2')])).toBe('feat/x-3');
    expect(freeBranchName('feat/y', [local('feat/x')])).toBe('feat/y');
  });
});

describe('preflight for a job that only reads', () => {
  const branch = local('feat/API-1_rate-limit');
  const readOnly = { ...request, readOnly: true };

  it('joins the ticket branch, and creates none', () => {
    expect(preflight(state({ branches: [main, branch] }), readOnly, NOW).plan).toEqual({
      mode: 'join',
      name: branch.name,
      remoteOnly: false,
    });
    const none = preflight(state(), readOnly, NOW);
    expect(none.plan).toEqual({ mode: 'stay' });
    expect(none.warnings).toContain('No branch carries API-1 yet: this job looks at main.');
  });

  it('takes the branch at its commit, on no branch, when the project folder holds it', () => {
    const held = state({ current: branch.name, branches: [main, branch] });
    const result = preflight(held, { ...readOnly, worktree: true }, NOW);
    expect(result.plan).toEqual({ mode: 'detached', from: branch.name });
    expect(result.blockers).toEqual([]);
    expect(result.warnings[0]).toBe(
      'feat/API-1_rate-limit is checked out in the project folder: this job gets a worktree at its last commit, on no branch, and cannot commit on it.',
    );
  });

  it('does the same when another worktree holds it', () => {
    const held = state({
      branches: [main, branch],
      worktrees: [{ path: '/data/worktrees/API/1', branch: branch.name }],
    });
    expect(preflight(held, readOnly, NOW).plan).toEqual({ mode: 'detached', from: branch.name });
  });

  it('still refuses a job that commits on a branch held elsewhere, saying what to do', () => {
    const held = state({ current: branch.name, branches: [main, branch] });
    expect(preflight(held, { ...request, worktree: true }, NOW).blockers).toEqual([
      'feat/API-1_rate-limit is checked out in the project folder: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.',
    ]);
  });

  it('refuses a branch that does not exist rather than creating it', () => {
    expect(preflight(state(), { ...readOnly, branch: 'feat/none' }, NOW).blockers).toEqual([
      'feat/none does not exist: a job that only reads a branch does not create one.',
    ]);
  });
});
