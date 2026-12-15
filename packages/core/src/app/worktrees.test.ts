import { describe, expect, it } from 'vitest';

import { HOST } from '../domain/environment.js';
import type { Instance, InstanceFolder } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import { instancesSpec } from '../store/collections.js';
import { decodeCollection, encodeCollection } from '../store/collection.js';
import { preflight, type GitState } from './preflight.js';
import {
  cloneRefusal,
  mainFolderHolder,
  supportClonePlace,
  underRoot,
  worktreeRefusal,
  worktreeSegments,
} from './worktrees.js';

const NOW = '2026-01-10T12:00:00.000Z';
const project: Project = {
  id: 'p1',
  key: 'API',
  name: 'api',
  environment: HOST,
  path: '/work/api',
  createdAt: NOW,
};

function instance(id: string, extra: Partial<Instance> = {}): Instance {
  return {
    id,
    projectIds: ['p1'],
    sessionIds: [`s-${id}`],
    environment: HOST,
    cwd: '/work/api',
    state: 'active',
    createdAt: NOW,
    lastSeenAt: NOW,
    ...extra,
  };
}

const inMain: InstanceFolder = { projectId: 'p1', path: '/work/api', worktree: false };
const inTree: InstanceFolder = {
  projectId: 'p1',
  path: '/data/worktrees/API/bbbbbbbb',
  worktree: true,
  branch: 'feat/API-2_x',
};

describe('mainFolderHolder', () => {
  it('is nobody when no instance works in the project folder', () => {
    expect(mainFolderHolder(project, [])).toBeUndefined();
    expect(mainFolderHolder(project, [instance('b', { folders: [inTree] })])).toBeUndefined();
  });

  it('is an active or sleeping instance working in the project folder', () => {
    const a = instance('a', { folders: [inMain] });
    expect(mainFolderHolder(project, [a])).toBe(a);
    const sleeping = instance('s', { folders: [inMain], state: 'sleeping' });
    expect(mainFolderHolder(project, [sleeping])).toBe(sleeping);
  });

  it('frees the folder once its instance is archived', () => {
    expect(
      mainFolderHolder(project, [instance('a', { folders: [inMain], state: 'archived' })]),
    ).toBeUndefined();
  });

  it('counts an instance recorded before folders existed as in the project folder', () => {
    const old = instance('old');
    expect(mainFolderHolder(project, [old])).toBe(old);
    expect(mainFolderHolder(project, [instance('x', { projectIds: ['p2'] })])).toBeUndefined();
  });

  it('ignores the instance asking', () => {
    expect(mainFolderHolder(project, [instance('a', { folders: [inMain] })], 'a')).toBeUndefined();
  });
});

describe('underRoot and supportClonePlace', () => {
  it('join under a root with its own separator, and give each support session a short folder', () => {
    expect(underRoot('C:\\data\\worktrees\\', ['API', '0f3e9c2a'])).toBe(
      'C:\\data\\worktrees\\API\\0f3e9c2a',
    );
    expect(supportClonePlace('/home/user/.dranops/worktrees', '0f3e9c2a-1111-2222')).toBe(
      '/home/user/.dranops/worktrees/support/0f3e9c2a',
    );
  });
});

describe('cloneRefusal', () => {
  it('names the uncommitted changes and the commits a support clone would lose', () => {
    expect(cloneRefusal('/w/support/1', [], [])).toBeUndefined();
    expect(cloneRefusal('/w/support/1', ['?? notes.md'], ['a1b2c3d Fix the query'])).toBe(
      [
        'The support clone /w/support/1 holds work that would be lost:',
        '  ?? notes.md',
        '  a1b2c3d Fix the query (commit pushed nowhere)',
        'Copy or push it, or use --force to remove the clone anyway.',
      ].join('\n'),
    );
  });
});

describe('worktreeSegments', () => {
  it('is <project key>/<short instance id>: short on purpose for Windows paths', () => {
    expect(worktreeSegments('API', '0f3e9c2a-1111-2222-3333-444455556666')).toEqual([
      'API',
      '0f3e9c2a',
    ]);
  });
});

describe('worktreeRefusal', () => {
  it('lets a clean worktree go', () => {
    expect(worktreeRefusal([{ path: '/w/a', changes: [] }])).toBeUndefined();
  });

  it('says what each dirty worktree holds, at most ten lines each', () => {
    const many = Array.from({ length: 12 }, (_, n) => ` M file${String(n)}.ts`);
    const text = worktreeRefusal([
      { path: '/w/a', changes: ['?? notes.txt'] },
      { path: '/w/b', changes: [] },
      { path: '/w/c', changes: many },
    ]);
    expect(text?.split('\n')).toEqual([
      'Uncommitted changes would be lost:',
      '/w/a',
      '  ?? notes.txt',
      '/w/c',
      ...many.slice(0, 10).map((l) => `  ${l}`),
      '  … and 2 more',
      'Commit or stash them in the worktree, or use --force to remove it anyway.',
    ]);
  });
});

describe('instances with folders', () => {
  it('are stored and read back; an instance without folders still reads', () => {
    const items = [instance('a', { folders: [inMain, inTree] }), instance('old')];
    expect(decodeCollection(instancesSpec, encodeCollection(instancesSpec, items))).toEqual({
      ok: true,
      value: items,
    });
  });
});

describe('preflight for a worktree', () => {
  const state: GitState = {
    current: 'feat/API-1_first',
    tracked: 4,
    untracked: 2,
    baseBranch: 'main',
    hasRemote: false,
    branches: [
      { name: 'main', local: true, remote: false },
      { name: 'feat/API-1_first', local: true, remote: false },
    ],
  };
  const worktree = { worktree: true } as const;

  it('ignores the state of the project folder: it is not touched', () => {
    expect(preflight(state, { code: 'API-2', title: 'Second', ...worktree }, NOW)).toEqual({
      plan: { mode: 'create', name: 'feat/API-2_second', from: 'main' },
      blockers: [],
      warnings: [],
    });
  });

  it('refuses a branch already checked out in the project folder', () => {
    expect(preflight(state, { code: 'API-1', title: 'First', ...worktree }, NOW).blockers).toEqual([
      'feat/API-1_first is checked out in the project folder: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.',
    ]);
  });

  it('refuses a branch checked out in another worktree', () => {
    const elsewhere: GitState = {
      ...state,
      current: 'main',
      branches: [...state.branches, { name: 'feat/API-3_x', local: true, remote: false }],
      worktrees: [{ path: '/data/worktrees/API/aaaa', branch: 'feat/API-3_x' }],
    };
    expect(preflight(elsewhere, { code: 'API-3', title: 'x', ...worktree }, NOW).blockers).toEqual([
      'feat/API-3_x is checked out in /data/worktrees/API/aaaa: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.',
    ]);
    // Switching the project folder to it is refused the same way.
    expect(
      preflight({ ...elsewhere, tracked: 0 }, { code: 'API-3', title: 'x' }, NOW).blockers,
    ).toEqual([
      'feat/API-3_x is checked out in /data/worktrees/API/aaaa: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.',
    ]);
  });

  it('starts a worktree with no branch detached on the base branch', () => {
    expect(preflight(state, worktree, NOW).plan).toEqual({ mode: 'detached', from: 'main' });
    const noBase: GitState = {
      tracked: state.tracked,
      untracked: state.untracked,
      hasRemote: false,
      branches: state.branches,
    };
    expect(preflight(noBase, worktree, NOW).plan).toEqual({
      mode: 'detached',
      from: 'HEAD',
    });
  });

  it('joins a branch that exists only on origin', () => {
    const remote: GitState = {
      ...state,
      hasRemote: true,
      fetchedAt: NOW,
      branches: [...state.branches, { name: 'fix/API-4_y', local: false, remote: true }],
    };
    expect(preflight(remote, { code: 'API-4', title: 'y', ...worktree }, NOW).plan).toEqual({
      mode: 'join',
      name: 'fix/API-4_y',
      remoteOnly: true,
    });
  });
});
