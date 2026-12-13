import { instancesSpec, type GitState, type Instance } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext, type TestSetup } from '../testing.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function refused(ctx: TestContext, ...argv: [...string[], string | number]): Promise<string> {
  ctx.errors.length = 0;
  const last = argv.at(-1);
  const code = typeof last === 'number' ? last : 1;
  const args = argv.filter((a): a is string => typeof a === 'string');
  expect(await run(args, ctx)).toBe(code);
  return ctx.errors.join('\n');
}

async function instances(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const clean: GitState = {
  current: 'main',
  tracked: 0,
  untracked: 0,
  baseBranch: 'main',
  hasRemote: false,
  branches: [{ name: 'main', local: true, remote: false }],
};

const short = (id: string | undefined): string => (id ?? '').slice(0, 8);

/** Project API in /work/api with tickets API-1 and API-2, git clean on main. */
async function twoTickets(extra: TestSetup = {}): Promise<TestContext> {
  const ctx = testContext({
    folders: ['/work', '/work/api'],
    gitStates: { 'host /work/api': clean },
    ...extra,
  });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Second task');
  return ctx;
}

describe('a second instance on a project', () => {
  it('gets a worktree; the first works in the project folder', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const lines = await ok(ctx, 'start', '--ticket', 'API-2');
    const [first, second] = await instances(ctx);
    const place = `/data/worktrees/API/${short(second?.id)}`;
    expect(first?.folders).toEqual([
      {
        projectId: first?.projectIds[0],
        path: '/work/api',
        worktree: false,
        branch: 'feat/API-1_rate-limit',
      },
    ]);
    expect(second?.folders).toEqual([
      {
        projectId: second?.projectIds[0],
        path: place,
        worktree: true,
        branch: 'feat/API-2_second-task',
      },
    ]);
    expect(second?.cwd).toBe(place);
    expect(ctx.gitCalls).toEqual([
      'host /work/api: create feat/API-1_rate-limit from main',
      `host /work/api: worktree add ${place} create feat/API-2_second-task from main`,
    ]);
    expect(ctx.launches[1]?.cwd).toBe(place);
    expect(lines).toContain(
      `Worktree ${place} on branch feat/API-2_second-task (created from main): instance ${short(first?.id)} works in /work/api.`,
    );
  });

  it('is not stopped by uncommitted changes in the project folder', async () => {
    const ctx = await twoTickets({ gitStates: { 'host /work/api': { ...clean, tracked: 3 } } });
    await ok(ctx, 'start', '--ticket', 'API-1', '--no-branch');
    await ok(ctx, 'start', '--ticket', 'API-2');
    expect((await instances(ctx))[1]?.folders?.[0]?.worktree).toBe(true);
  });

  it('gets a worktree while the first instance sleeps, not once it is archived', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const [first] = await instances(ctx);
    await ok(ctx, 'sleep', short(first?.id));
    await ok(ctx, 'start', '--ticket', 'API-2');
    expect((await instances(ctx))[1]?.folders?.[0]?.worktree).toBe(true);
    await ok(ctx, 'archive', short(first?.id));
    await ok(ctx, 'archive', short((await instances(ctx))[1]?.id));
    await ok(ctx, 'start', '--project', 'API');
    expect((await instances(ctx))[2]?.folders?.[0]?.worktree).toBe(false);
  });

  it('starts detached on the base branch without a ticket', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    await ok(ctx, 'start', '--project', 'API');
    const second = (await instances(ctx))[1];
    expect(ctx.gitCalls.at(-1)).toBe(
      `host /work/api: worktree add /data/worktrees/API/${short(second?.id)} detached at main`,
    );
    expect(second?.folders?.[0]?.branch).toBeUndefined();
  });

  it('stays in the project folder with --no-branch, and says who else is there', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const lines = await ok(ctx, 'start', '--ticket', 'API-2', '--no-branch');
    const [first, second] = await instances(ctx);
    expect(second?.folders?.[0]).toMatchObject({ path: '/work/api', worktree: false });
    expect(lines).toContain(`Warning: instance ${short(first?.id)} also works in /work/api.`);
    expect(ctx.gitCalls).toHaveLength(1);
  });

  it('refuses the branch the first instance has checked out, before creating anything', async () => {
    const ctx = await twoTickets({
      gitStates: {
        'host /work/api': {
          ...clean,
          current: 'feat/API-1_rate-limit',
          branches: [
            ...clean.branches,
            { name: 'feat/API-1_rate-limit', local: true, remote: false },
          ],
        },
      },
    });
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(await refused(ctx, 'start', '--ticket', 'API-1')).toMatch(
      /checked out in the project folder/,
    );
    expect(await instances(ctx)).toHaveLength(1);
  });

  it('points a refused start to the instance that already works on the ticket', async () => {
    const ctx = await twoTickets({
      gitStates: {
        'host /work/api': {
          ...clean,
          current: 'feat/API-1_rate-limit',
          branches: [
            ...clean.branches,
            { name: 'feat/API-1_rate-limit', local: true, remote: false },
          ],
        },
      },
    });
    await ok(ctx, 'start', '--ticket', 'API-1');
    const [first] = await instances(ctx);
    await ok(ctx, 'sleep', short(first?.id));
    expect((await refused(ctx, 'start', '--ticket', 'API-1')).split('\n')).toEqual([
      'feat/API-1_rate-limit is checked out in the project folder: git cannot check it out twice. Archive the instance working there first, or choose another branch with --branch <name>.',
      `Instance ${short(first?.id)} already works on API-1: continue it with dranops resume API-1.`,
      'Or start on the current branch with --no-branch.',
    ]);
  });

  it('names the instance to resume when the ticket has had several', async () => {
    const ctx = await twoTickets({
      gitStates: {
        'host /work/api': {
          ...clean,
          current: 'feat/API-1_rate-limit',
          branches: [
            ...clean.branches,
            { name: 'feat/API-1_rate-limit', local: true, remote: false },
          ],
        },
      },
    });
    await ok(ctx, 'start', '--ticket', 'API-1');
    const [first] = await instances(ctx);
    await ok(ctx, 'archive', short(first?.id));
    await ok(ctx, 'start', '--ticket', 'API-1', '--no-branch');
    const second = (await instances(ctx))[1];
    expect(await refused(ctx, 'start', '--ticket', 'API-1')).toContain(
      `Instance ${short(second?.id)} already works on API-1: continue it with dranops resume ${short(second?.id)}.`,
    );
  });

  it('cannot make a worktree when git cannot read the repository', async () => {
    const ctx = await twoTickets({ gitStates: {} });
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(await refused(ctx, 'start', '--ticket', 'API-2')).toMatch(
      /git could not read \/work\/api: no worktree can be made.*--no-branch/s,
    );
    expect(await instances(ctx)).toHaveLength(1);
  });

  it('removes the fresh worktree when the agent cannot start', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const failing = {
      ...ctx,
      launch: () => Promise.resolve({ ok: false as const, error: 'no agent' }),
    };
    expect(await run(['start', '--ticket', 'API-2'], failing)).toBe(1);
    expect(await instances(ctx)).toHaveLength(1);
    expect(ctx.gitCalls.at(-1)).toMatch(
      /^host \/work\/api: worktree remove \/data\/worktrees\/API\/\S+ --force$/,
    );
  });
});

describe('a worktree when the instance is put away', () => {
  async function inWorktree(extra: TestSetup = {}) {
    const ctx = await twoTickets(extra);
    await ok(ctx, 'start', '--ticket', 'API-1');
    await ok(ctx, 'start', '--ticket', 'API-2');
    const second = (await instances(ctx))[1];
    return { ctx, id: short(second?.id), place: `/data/worktrees/API/${short(second?.id)}` };
  }

  it('is kept while the instance sleeps', async () => {
    const { ctx, id } = await inWorktree();
    await ok(ctx, 'sleep', id);
    expect(ctx.gitCalls.filter((c) => c.includes('remove'))).toEqual([]);
  });

  it('is removed on archive, its branch kept', async () => {
    const { ctx, id, place } = await inWorktree();
    const lines = await ok(ctx, 'archive', id);
    expect(ctx.gitCalls.at(-1)).toBe(`host /work/api: worktree remove ${place}`);
    expect(lines).toContain(`Removed the worktree ${place} (branch feat/API-2_second-task kept).`);
    expect((await instances(ctx))[1]?.state).toBe('archived');
  });

  it('is not removed while it holds changes: nothing changes and the changes are listed', async () => {
    const { ctx, id, place } = await inWorktree();
    ctx.worktreeChanges.set(place, [' M src/a.ts', '?? notes.txt']);
    // Its own exit code: only --force is missing, which a caller can ask about.
    const message = await refused(ctx, 'archive', id, 3);
    expect(message.split('\n')).toEqual([
      'Uncommitted changes would be lost:',
      place,
      '   M src/a.ts',
      '  ?? notes.txt',
      'Commit or stash them in the worktree, or use --force to remove it anyway.',
    ]);
    expect((await instances(ctx))[1]?.state).toBe('active');
    expect(ctx.gitCalls.filter((c) => c.includes('remove'))).toEqual([]);
    await ok(ctx, 'archive', id, '--force');
    expect(ctx.gitCalls.at(-1)).toBe(`host /work/api: worktree remove ${place} --force`);
  });

  it('is removed when the instance is forgotten, with the same refusal', async () => {
    const { ctx, id, place } = await inWorktree();
    ctx.worktreeChanges.set(place, ['?? notes.txt']);
    expect(await refused(ctx, 'forget', id, 3)).toMatch(/would be lost/);
    expect(await instances(ctx)).toHaveLength(2);
    await ok(ctx, 'forget', id, '--force');
    expect(await instances(ctx)).toHaveLength(1);
  });

  it('is made again on its branch when an archived instance resumes', async () => {
    const { ctx, id, place } = await inWorktree();
    await ok(ctx, 'archive', id);
    const lines = await ok(ctx, 'resume', id);
    expect(ctx.gitCalls.at(-1)).toBe(
      `host /work/api: worktree add ${place} join feat/API-2_second-task`,
    );
    expect(lines).toContain(`Worktree ${place} made again on branch feat/API-2_second-task.`);
    expect(ctx.launches.at(-1)?.cwd).toBe(place);
  });

  it('is reused as it is when the instance resumes from sleep', async () => {
    const { ctx, id, place } = await inWorktree();
    await ok(ctx, 'sleep', id);
    const calls = ctx.gitCalls.length;
    await ok(ctx, 'resume', id);
    expect(ctx.gitCalls).toHaveLength(calls);
    expect(ctx.launches.at(-1)?.cwd).toBe(place);
  });
});

describe('worktree list', () => {
  it('lists the worktrees of instances with their branch, state, age and size', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    await ok(ctx, 'start', '--ticket', 'API-2');
    const second = (await instances(ctx))[1];
    const place = `/data/worktrees/API/${short(second?.id)}`;
    ctx.folderSizes.set(place, 3 * 1024 * 1024);
    expect(await ok(ctx, 'worktree', 'list')).toEqual([
      'INSTANCE  TICKET  PROJECT  BRANCH                  STATE   AGE  SIZE    PATH',
      `${short(second?.id).padEnd(8)}  API-2   API      feat/API-2_second-task  active  0s   3.0 MB  ${place}`,
    ]);
  });

  it('says when there is none', async () => {
    const ctx = await twoTickets();
    expect(await ok(ctx, 'worktree', 'list')).toEqual(['No worktrees.']);
  });
});

describe('worktrees for a ticket on several projects', () => {
  it('makes one worktree per repository that is in use', async () => {
    const ctx = testContext({
      folders: ['/work', '/work/api', '/work/web'],
      gitStates: { 'host /work/api': clean, 'host /work/web': clean },
    });
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'project', 'add', '/work/web');
    await ok(ctx, 'ticket', 'add', '--project', 'API', '--project', 'WEB', '--title', 'Both');
    await ok(ctx, 'start', '--ticket', 'API-1');
    await ok(ctx, 'start', '--ticket', 'API-1', '--branch', 'feat/API-1_again');
    const second = (await instances(ctx))[1];
    const id = short(second?.id);
    expect(second?.folders?.map((f) => [f.path, f.worktree, f.branch])).toEqual([
      [`/data/worktrees/API/${id}`, true, 'feat/API-1_again'],
      [`/data/worktrees/WEB/${id}`, true, 'feat/API-1_again'],
    ]);
    expect(ctx.launches[1]?.request.extraDirs).toEqual([`/data/worktrees/WEB/${id}`]);
  });
});

describe('a worktree of a WSL project', () => {
  it('lives in the distribution, under ~/.dranops/worktrees', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: [String.raw`\\wsl.localhost\Ubuntu\home\user\app`],
      repos: { 'wsl:Ubuntu /home/user/app': '/home/user/app' },
      wslAgents: { Ubuntu: { agent: '/usr/bin/claude', node: '/usr/bin/node', nodeMajor: 22 } },
      gitStates: { 'wsl:Ubuntu /home/user/app': clean },
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/app', '--key', 'APP');
    await ok(ctx, 'start', '--project', 'APP');
    await ok(ctx, 'start', '--project', 'APP');
    const second = (await instances(ctx))[1];
    const place = `/home/user/.dranops/worktrees/APP/${short(second?.id)}`;
    expect(second?.cwd).toBe(place);
    expect(ctx.gitCalls.at(-1)).toBe(
      `wsl:Ubuntu /home/user/app: worktree add ${place} detached at main`,
    );
    expect(ctx.launches[1]?.cwd).toBe(place);
  });
});

describe('--branch outside a project', () => {
  it('is refused rather than ignored', async () => {
    const ctx = await twoTickets();
    expect(await refused(ctx, 'start', '--branch', 'x')).toBe(
      '--branch needs a project: give --project or --ticket.',
    );
  });
});

describe('the branch in the session list', () => {
  it('is shown for instances on a branch', async () => {
    const ctx = await twoTickets();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const lines = await ok(ctx, 'sessions');
    expect(lines[0]).toMatch(/TICKET\s+BRANCH\s+AGE/);
    expect(lines[1]).toMatch(/API-1\s+feat\/API-1_rate-limit\s/);
  });
});
