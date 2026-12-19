import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hostGit } from './git.js';

// Real git, real repositories in a temporary folder, no network: a "remote" on disk.
let base: string;
let remote: string;
let seed: string;
let clone: string;

/** Each test starts git many times: a loaded machine takes more than the default five seconds. */
const SLOW = 30_000;

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

function commit(cwd: string, file: string, text: string): void {
  writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `change ${file}`);
}

beforeAll(() => {
  // The name git reports: no symbolic link (macOS) and no short name (Windows).
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'dranops-git-')));
  remote = path.join(base, 'remote.git');
  seed = path.join(base, 'seed');
  clone = path.join(base, 'my clone');
  mkdirSync(remote);
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  commit(seed, 'a.txt', 'one\n');
  git(seed, 'remote', 'add', 'origin', remote);
  git(seed, 'push', '-q', 'origin', 'main');
  git(seed, 'switch', '-q', '-c', 'fix/API-2_y');
  commit(seed, 'a.txt', 'two\n');
  git(seed, 'push', '-q', 'origin', 'fix/API-2_y');
  git(seed, 'switch', '-q', 'main');
  git(base, 'clone', '-q', remote, clone);
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('hostGit on real repositories', { timeout: SLOW }, () => {
  const probe = hostGit();

  it('reads a fresh clone: branches on both sides, and a fetch time although never fetched', async () => {
    const root = await probe.root(clone);
    expect(root).toBeDefined();
    const state = await probe.state(root ?? '');
    expect(state).toMatchObject({
      current: 'main',
      tracked: 0,
      untracked: 0,
      baseBranch: 'main',
      hasRemote: true,
    });
    expect(state?.branches.map((b) => [b.name, b.local, b.remote])).toEqual([
      ['main', true, true],
      ['fix/API-2_y', false, true],
    ]);
    // A clone writes no FETCH_HEAD: its time comes from the remote's reflog.
    expect(Date.now() - Date.parse(state?.fetchedAt ?? '')).toBeLessThan(120_000);
  });

  it('counts tracked and untracked changes apart, and reads a repository with no remote', async () => {
    const root = (await probe.root(clone)) ?? '';
    writeFileSync(path.join(clone, 'a.txt'), 'edited\n');
    writeFileSync(path.join(clone, 'new.txt'), 'new\n');
    expect(await probe.state(root)).toMatchObject({ tracked: 1, untracked: 1 });
    git(clone, 'checkout', '-q', '--', 'a.txt');
    rmSync(path.join(clone, 'new.txt'));
    const lonely = path.join(base, 'lonely');
    mkdirSync(lonely);
    git(lonely, 'init', '-q', '-b', 'main');
    const state = await probe.state((await probe.root(lonely)) ?? '');
    expect(state?.hasRemote).toBe(false);
    expect(state?.fetchedAt).toBeUndefined();
    expect(state?.baseBranch).toBeUndefined();
  });

  it('creates, joins a remote-only branch and joins a local one', async () => {
    const root = (await probe.root(clone)) ?? '';
    await expect(
      probe.switchTo(root, { mode: 'create', name: 'feat/API-1_x', from: 'main' }),
    ).resolves.toEqual({ ok: true, value: undefined });
    expect((await probe.state(root))?.current).toBe('feat/API-1_x');
    await probe.switchTo(root, { mode: 'join', name: 'main', remoteOnly: false });
    await probe.switchTo(root, { mode: 'join', name: 'fix/API-2_y', remoteOnly: true });
    const state = await probe.state(root);
    expect(state?.current).toBe('fix/API-2_y');
    expect(state?.branches.find((b) => b.name === 'fix/API-2_y')).toMatchObject({
      local: true,
      remote: true,
    });
    await probe.switchTo(root, { mode: 'join', name: 'main', remoteOnly: false });
  });

  it("explains a refusal in git's words when a change would be overwritten", async () => {
    const root = (await probe.root(clone)) ?? '';
    await probe.switchTo(root, { mode: 'join', name: 'main', remoteOnly: false });
    // fix/API-2_y changes a.txt; an uncommitted change to it blocks the switch.
    git(clone, 'branch', '-q', '-D', 'fix/API-2_y');
    writeFileSync(path.join(clone, 'a.txt'), 'uncommitted\n');
    const result = await probe.switchTo(root, {
      mode: 'join',
      name: 'fix/API-2_y',
      remoteOnly: true,
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(
      /^Could not switch to fix\/API-2_y: error: Your local changes/,
    );
    git(clone, 'checkout', '-q', '--', 'a.txt');
  });

  it('fetches on request: a new commit on origin shows as behind, and the fetch time moves', async () => {
    const root = (await probe.root(clone)) ?? '';
    const before = (await probe.state(root))?.fetchedAt ?? '';
    commit(seed, 'b.txt', 'later\n');
    git(seed, 'push', '-q', 'origin', 'main');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(
      (await probe.state(root))?.branches.find((b) => b.name === 'main')?.behind,
    ).toBeUndefined();
    await expect(probe.fetch(root)).resolves.toEqual({ ok: true, value: undefined });
    const after = await probe.state(root);
    expect(after?.branches.find((b) => b.name === 'main')?.behind).toBe(1);
    expect(Date.parse(after?.fetchedAt ?? '')).toBeGreaterThan(Date.parse(before));
  });

  it('reports a fetch that fails', async () => {
    const root = (await probe.root(clone)) ?? '';
    git(clone, 'remote', 'set-url', 'origin', path.join(base, 'does-not-exist.git'));
    const result = await probe.fetch(root);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/^Could not fetch: fatal:/);
  });
});

describe('worktrees on real repositories', { timeout: SLOW }, () => {
  const probe = hostGit();

  it('creates a worktree in a folder with spaces, sees it, refuses to remove it dirty, then removes it', async () => {
    const root = (await probe.root(clone)) ?? '';
    await probe.switchTo(root, { mode: 'join', name: 'main', remoteOnly: false });
    const place = path.join(base, 'work trees', 'API', 'aaaa1111');
    await expect(
      probe.addWorktree(root, place, { mode: 'create', name: 'feat/API-9_tree', from: 'main' }),
    ).resolves.toEqual({ ok: true, value: undefined });
    expect((await probe.root(place)) ?? '').toBe(path.resolve(place));
    const state = await probe.state(root);
    expect(state?.worktrees).toEqual([{ path: path.resolve(place), branch: 'feat/API-9_tree' }]);
    // The project folder's branch is the one git refuses to check out a second time.
    const twice = await probe.addWorktree(root, path.join(base, 'other'), {
      mode: 'join',
      name: 'feat/API-9_tree',
      remoteOnly: false,
    });
    expect(twice.ok).toBe(false);

    await expect(probe.worktreeChanges(place)).resolves.toEqual([]);
    writeFileSync(path.join(place, 'draft.txt'), 'not committed\n');
    await expect(probe.worktreeChanges(place)).resolves.toEqual(['?? draft.txt']);
    const refused = await probe.removeWorktree(root, place, false);
    expect(refused.ok).toBe(false);
    await expect(probe.removeWorktree(root, place, true)).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    expect((await probe.state(root))?.worktrees).toEqual([]);
    await expect(probe.worktreeChanges(place)).resolves.toBeUndefined();
  });

  it('starts a detached worktree and re-adds one on its branch after removal', async () => {
    const root = (await probe.root(clone)) ?? '';
    const place = path.join(base, 'wt-detached');
    await probe.addWorktree(root, place, { mode: 'detached', from: 'main' });
    expect((await probe.state(root))?.worktrees).toEqual([{ path: path.resolve(place) }]);
    await probe.removeWorktree(root, place, false);
    const again = await probe.addWorktree(root, place, {
      mode: 'join',
      name: 'feat/API-9_tree',
      remoteOnly: false,
    });
    expect(again).toEqual({ ok: true, value: undefined });
    await probe.removeWorktree(root, place, false);
  });
});

describe('support clones on real repositories', { timeout: SLOW }, () => {
  const probe = hostGit();

  it('clones a template, sees its changes and its commits pushed nowhere, and removes only a clone root', async () => {
    const place = path.join(base, 'support clones', 'support', 'bbbb2222');
    await expect(probe.clone(clone, place)).resolves.toEqual({ ok: true, value: undefined });
    expect(await probe.root(place)).toBe(path.resolve(place));
    await expect(probe.worktreeChanges(place)).resolves.toEqual([]);
    await expect(probe.unpushedCommits(place)).resolves.toEqual([]);
    writeFileSync(path.join(place, 'notes.md'), 'what was found\n');
    await expect(probe.worktreeChanges(place)).resolves.toEqual(['?? notes.md']);
    commit(place, 'notes.md', 'what was found\n');
    const commits = await probe.unpushedCommits(place);
    expect(commits).toHaveLength(1);
    expect(commits?.[0]).toMatch(/^[0-9a-f]+ change notes\.md$/);
    // A folder inside the clone is not a clone: nothing is removed.
    mkdirSync(path.join(place, 'sub'));
    expect((await probe.removeClone(path.join(place, 'sub'))).ok).toBe(false);
    await expect(probe.removeClone(place)).resolves.toEqual({ ok: true, value: undefined });
    await expect(probe.worktreeChanges(place)).resolves.toBeUndefined();
    // The template is untouched.
    expect(await probe.root(clone)).toBe(path.resolve(clone));
  });
});

describe('merged branches on real repositories', { timeout: SLOW }, () => {
  const probe = hostGit();

  it('names a branch merged into the base, not one just made from it nor one with its own work', async () => {
    const repo = path.join(base, 'merged');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    commit(repo, 'a.txt', 'one\n');
    git(repo, 'switch', '-q', '-c', 'feat/API-3_done');
    commit(repo, 'b.txt', 'done\n');
    git(repo, 'switch', '-q', 'main');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'feat/API-3_done');
    git(repo, 'branch', '-q', 'feat/API-4_fresh');
    git(repo, 'switch', '-q', '-c', 'feat/API-5_open');
    commit(repo, 'c.txt', 'open\n');
    git(repo, 'switch', '-q', 'main');
    const state = await probe.state((await probe.root(repo)) ?? '');
    expect(state?.merged).toEqual(['feat/API-3_done']);
  });
});
