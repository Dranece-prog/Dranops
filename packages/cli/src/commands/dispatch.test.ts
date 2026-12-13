import { instancesSpec, type GitState, type Instance } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext, type TestSetup } from '../testing.js';
import type { StartPreview } from './instances.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function refused(ctx: TestContext, ...argv: string[]): Promise<string> {
  ctx.errors.length = 0;
  expect(await run(argv, ctx)).toBe(1);
  return ctx.errors.join('\n');
}

async function instances(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const short = (id: string | undefined): string => (id ?? '').slice(0, 8);
const BRANCH = 'feat/API-1_rate-limit';

/** API on the ticket's branch already; DOC beside it; API-1 to work on. */
async function onBranch(extra: TestSetup = {}): Promise<TestContext> {
  const state: GitState = {
    current: BRANCH,
    tracked: 0,
    untracked: 0,
    baseBranch: 'main',
    hasRemote: false,
    branches: [
      { name: 'main', local: true, remote: false },
      { name: BRANCH, local: true, remote: false },
    ],
  };
  const ctx = testContext({
    folders: ['/work', '/work/api', '/work/doc'],
    gitStates: { 'host /work/api': state },
    ...extra,
  });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'project', 'add', '/work/doc');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  return ctx;
}

const preview = async (ctx: TestContext, ...args: string[]): Promise<StartPreview> =>
  JSON.parse((await ok(ctx, 'start', ...args, '--dry-run', '--json')).join('\n')) as StartPreview;

describe('start with a job scope', () => {
  it('asks for the scope in the first message, and passes the effort', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1', '--scope', 'analyse', '--effort', 'high');
    const request = ctx.launches[0]?.request;
    expect(request?.effort).toBe('high');
    expect(request?.prompt?.split('\n\n').at(-1)).toMatch(/^Analyse the ticket and the code/);
  });

  it('refuses a scope or an effort it does not know, naming the ones it does', async () => {
    const ctx = await onBranch();
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--scope', 'deploy')).toBe(
      '"deploy" is not a job scope: full, analyse, implement, test, review.',
    );
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--effort', 'huge')).toBe(
      '"huge" is not an effort level: low, medium, high, xhigh, max.',
    );
    expect(ctx.launches).toEqual([]);
  });

  it('reviews a branch the development instance holds from a worktree on no branch', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--scope', 'review');
    const review = (await instances(ctx))[1];
    const place = `/data/worktrees/API/${short(review?.id)}`;
    expect(ctx.gitCalls.at(-1)).toBe(`host /work/api: worktree add ${place} detached at ${BRANCH}`);
    expect(lines).toContain(
      `Warning: ${BRANCH} is checked out in the project folder: this job gets a worktree at its last commit, on no branch, and cannot commit on it.`,
    );
    expect(review?.folders?.[0]).toMatchObject({ path: place, worktree: true });
  });

  it('still refuses a second job that would commit on the held branch', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--scope', 'implement')).toMatch(
      /git cannot check it out twice\. Archive the instance working there first/,
    );
  });
});

describe('start with projects added or left out', () => {
  it('gives the session the added project as an extra folder', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1', '--add-project', 'DOC');
    expect(ctx.launches[0]?.request.extraDirs).toEqual(['/work/doc']);
  });
});

describe('start --dry-run', () => {
  it('says what a start would do with --json, changing nothing', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const calls = ctx.gitCalls.length;
    const shown = await preview(ctx, '--ticket', 'API-1', '--scope', 'review');
    expect(shown).toMatchObject({
      environment: 'host',
      scope: 'review',
      leftOut: [],
      blockers: [],
      projects: [
        {
          key: 'API',
          path: '/data/worktrees/API',
          worktree: true,
          plan: { mode: 'detached', from: BRANCH },
          current: BRANCH,
          suggestions: [BRANCH],
        },
      ],
    });
    expect(shown.warnings).toHaveLength(1);
    expect(ctx.gitCalls).toHaveLength(calls);
    expect(ctx.launches).toHaveLength(1);
    expect(await instances(ctx)).toHaveLength(1);
  });

  it('lists refusals in the JSON, so a card can show them', async () => {
    const ctx = await onBranch();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const shown = await preview(ctx, '--ticket', 'API-1');
    expect(shown.blockers[0]).toMatch(/git cannot check it out twice/);
    expect(shown.blockers.at(-1)).toBe('Or start on the current branch with --no-branch.');
  });

  it('prints the plan in words, and refuses like a start would', async () => {
    const ctx = await onBranch();
    expect(await ok(ctx, 'start', '--ticket', 'API-1', '--dry-run')).toEqual([
      `API: /work/api on branch ${BRANCH}, as it is`,
    ]);
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--dry-run')).toMatch(/twice/);
  });

  it('does not start a stopped distribution to look', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: ['\\\\wsl.localhost\\Ubuntu\\home\\user\\shop'],
      repos: { 'wsl:Ubuntu /home/user/shop': '/home/user/shop' },
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/shop', '--key', 'SHOP');
    await ok(ctx, 'ticket', 'add', '--project', 'shop', '--title', 'One');
    ctx.setDistros([]);
    const shown = await preview(ctx, '--ticket', 'SHOP-1');
    expect(shown).toMatchObject({ environment: 'wsl:Ubuntu', stopped: 'Ubuntu', projects: [] });
    expect(ctx.gitCalls).toEqual([]);
  });

  it('wants --json only with --dry-run', async () => {
    const ctx = await onBranch();
    ctx.errors.length = 0;
    expect(await run(['start', '--ticket', 'API-1', '--json'], ctx)).toBe(2);
  });
});
