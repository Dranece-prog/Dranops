import os from 'node:os';
import path from 'node:path';

import {
  instancesSpec,
  reportStep,
  workflowsSpec,
  type GitState,
  type Instance,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext } from '../testing.js';
import type { StartPreview } from './instances.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function instances(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const BRANCH = 'feat/API-1_rate-limit';
const NOW = '2026-01-01T00:00:00.000Z';
const file = (name: string, description: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\nYou are ${name}.\n`;
const USER_AGENTS = path.join(os.homedir(), '.claude', 'agents');
const MANAGER = {
  [path.join(USER_AGENTS, 'project-manager.md')]: file('project-manager', 'Manages.'),
};
const PROJECT_AGENTS = {
  [path.join('/work/api', '.claude', 'agents', 'api-developer.md')]: file(
    'api-developer',
    'Develops in api.',
    'model: sonnet\ntools: Read, Edit\n',
  ),
  [path.join('/work/doc', '.claude', 'agents', 'doc-writer.md')]: file(
    'doc-writer',
    'Writes docs.',
  ),
};

/** API on the ticket's branch already, DOC beside it, API-1 to work on. */
async function setup(agentFiles: Record<string, string> = {}): Promise<TestContext> {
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
    agentFiles,
  });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'project', 'add', '/work/doc');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  return ctx;
}

describe('start on a ticket, as the project manager', () => {
  it('runs as the project manager when one is defined, and says so', async () => {
    const ctx = await setup(MANAGER);
    const lines = await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.launches[0]?.request.agent).toBe('project-manager');
    expect(lines).toContain(
      'Runs as the agent project-manager, which delegates to the specialised agents (--no-manager starts without it).',
    );
  });

  it('runs as no agent without a definition, for a single job, with --no-manager, or as the agent asked for', async () => {
    const none = await setup();
    await ok(none, 'start', '--ticket', 'API-1');
    expect(none.launches[0]?.request.agent).toBeUndefined();

    const review = await setup(MANAGER);
    await ok(review, 'start', '--ticket', 'API-1', '--scope', 'analyse');
    expect(review.launches[0]?.request.agent).toBeUndefined();

    const declined = await setup(MANAGER);
    await ok(declined, 'start', '--ticket', 'API-1', '--no-manager');
    expect(declined.launches[0]?.request.agent).toBeUndefined();

    const chosen = await setup(MANAGER);
    await ok(chosen, 'start', '--ticket', 'API-1', '--agent', 'reviewer');
    expect(chosen.launches[0]?.request.agent).toBe('reviewer');

    const free = await setup(MANAGER);
    await ok(free, 'start', '--project', 'API');
    expect(free.launches[0]?.request.agent).toBeUndefined();
  });

  it('says in the preview which agent the session would run as', async () => {
    const ctx = await setup(MANAGER);
    const preview = JSON.parse(
      (await ok(ctx, 'start', '--ticket', 'API-1', '--dry-run', '--json')).join('\n'),
    ) as StartPreview;
    expect(preview.agent).toBe('project-manager');
  });
});

describe("start: the projects' agents a session would not see", () => {
  it('gives a session in a worktree its project agents, and those of the added projects', async () => {
    const ctx = await setup({ ...MANAGER, ...PROJECT_AGENTS });
    await ok(ctx, 'start', '--ticket', 'API-1', '--add-project', 'DOC');
    // In the project folder, the agent CLI reads the project's agents itself.
    expect(ctx.launches[0]?.request.agents).toEqual({
      'doc-writer': { description: 'Writes docs.', prompt: 'You are doc-writer.' },
    });
    await ok(ctx, 'start', '--ticket', 'API-1', '--scope', 'review');
    const review = (await instances(ctx))[1];
    expect(review?.folders?.[0]).toMatchObject({ worktree: true });
    expect(ctx.launches[1]?.request.agents).toEqual({
      'api-developer': {
        description: 'Develops in api.',
        prompt: 'You are api-developer.',
        tools: ['Read', 'Edit'],
        model: 'sonnet',
      },
    });
  });

  it('gives them again when the session is resumed', async () => {
    const ctx = await setup({ ...MANAGER, ...PROJECT_AGENTS });
    await ok(ctx, 'start', '--ticket', 'API-1', '--add-project', 'DOC');
    const [instance] = await instances(ctx);
    await ok(ctx, 'resume', instance?.id ?? '');
    expect(ctx.launches[1]?.request.agents).toEqual({
      'doc-writer': { description: 'Writes docs.', prompt: 'You are doc-writer.' },
    });
  });

  it('gives them again to the steps a workflow runs after a gate', async () => {
    const ctx = await setup({ ...MANAGER, ...PROJECT_AGENTS });
    ctx.duringLaunch = async (_request, instanceId) => {
      await ctx.store.update(workflowsSpec, (items) =>
        items.map((wf) => {
          const step = wf.steps.find((s) => s.state === 'running');
          if (wf.instanceId !== instanceId || step === undefined) return wf;
          const next = reportStep(wf, step.id, { outcome: 'done', summary: 'Done.' }, [], NOW);
          if (!next.ok) throw new Error(next.error);
          return next.value;
        }),
      );
    };
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--add-project',
      'DOC',
      '--workflow',
      'shipped-trivial',
    );
    const [instance] = await instances(ctx);
    await ok(ctx, 'gate', instance?.id ?? '', 'delivery', 'approve');
    await ok(ctx, 'step', instance?.id ?? '');
    expect(ctx.launches).toHaveLength(5);
    expect(ctx.launches.at(-1)?.request.agents).toEqual({
      'doc-writer': { description: 'Writes docs.', prompt: 'You are doc-writer.' },
    });
  });

  it('passes none when every agent is in sight', async () => {
    const ctx = await setup({ ...MANAGER, ...PROJECT_AGENTS });
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.launches[0]?.request.agents).toBeUndefined();
  });
});
