import { MODELS } from '@dranops/agent-claude';
import {
  GH_ISSUE_FIELDS,
  GH_PULL_FIELDS,
  instancesSpec,
  notesSpec,
  reportStep,
  workflowsSpec,
  type Instance,
  type Note,
  type StatusFile,
  type StepReport,
  type Workflow,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext } from '../testing.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function refused(ctx: TestContext, ...argv: string[]): Promise<string> {
  ctx.errors.length = 0;
  const code = await run(argv, ctx);
  expect(code).not.toBe(0);
  return ctx.errors.join('\n');
}

async function load<T>(
  ctx: TestContext,
  spec: Parameters<TestContext['store']['load']>[0],
): Promise<T[]> {
  const result = await ctx.store.load(spec);
  if (!result.ok) throw new Error(result.error);
  return result.value as T[];
}

const workflow = async (ctx: TestContext): Promise<Workflow> => {
  const [wf] = await load<Workflow>(ctx, workflowsSpec);
  if (!wf) throw new Error('no workflow');
  return wf;
};
const instance = async (ctx: TestContext): Promise<Instance> => {
  const [one] = await load<Instance>(ctx, instancesSpec);
  if (!one) throw new Error('no instance');
  return one;
};
const states = async (ctx: TestContext) =>
  (await workflow(ctx)).steps.map((s) => `${s.id}:${s.state}`);

/** The agent of the running step reports, as it would through Dranops' tools. */
function agentReports(
  ctx: TestContext,
  decide: (step: string, runs: number) => StepReport | undefined,
) {
  ctx.duringLaunch = async (_request, instanceId) => {
    await ctx.store.update(workflowsSpec, (items) =>
      items.map((wf) => {
        const step = wf.steps.find((s) => s.state === 'running');
        if (wf.instanceId !== instanceId || step === undefined) return wf;
        const report = decide(step.id, step.runs);
        if (report === undefined) return wf;
        const next = reportStep(wf, step.id, report, MODELS, '2026-01-01T00:00:00.000Z');
        if (!next.ok) throw new Error(next.error);
        return next.value;
      }),
    );
  };
}

async function setup(): Promise<TestContext> {
  const ctx = testContext({ folders: ['/work', '/work/api'] });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  return ctx;
}

const done = { outcome: 'done', summary: 'Done.' } as const;

describe('start with a workflow', () => {
  it('runs the automatic steps one after the other, each with its model and permissions, up to a gate', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const requests = ctx.launches.map((l) => l.request);
    expect(
      requests.map((r) => `${r.mode} ${r.model ?? ''} ${r.permissions?.access ?? ''}`),
    ).toEqual(['start opus read', 'resume opus read', 'resume sonnet edit', 'resume opus read']);
    // One conversation: every step resumes the session the first one started.
    expect(new Set(requests.map((r) => r.sessionId)).size).toBe(1);
    expect(requests[0]?.prompt?.startsWith('Work on ticket API-1: Rate limit')).toBe(true);
    expect(requests[0]?.prompt).toContain('Step analysis: analyse the ticket');
    expect(requests[1]?.prompt?.startsWith('Step plan: ')).toBe(true);
    expect(await states(ctx)).toEqual([
      'analysis:done',
      'plan:done',
      'implementation:done',
      'review:done',
      'delivery:waiting',
    ]);
    const id = (await instance(ctx)).id.slice(0, 8);
    expect(lines.at(-1)).toBe(
      `Step delivery waits for you: approve or rework it in Dranops, or run dranops gate ${id} delivery approve.`,
    );
  });

  it('goes on once the user approves the gate, to the end', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    const lines = await ok(ctx, 'step', id);
    expect(ctx.launches.at(-1)?.request).toMatchObject({ mode: 'resume', model: 'sonnet' });
    expect(ctx.launches.at(-1)?.request.prompt).toContain('Step delivery: deliver the work');
    expect(lines.at(-1)).toBe('The workflow is done.');
  });

  it('writes one line of the run log when the job ends, none at a gate', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    expect(ctx.runs).toEqual([]);
    const id = (await instance(ctx)).id;
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    await ok(ctx, 'step', id);
    expect(ctx.runs).toHaveLength(1);
    expect(ctx.runs[0]).toMatchObject({
      instanceId: id,
      ticket: 'API-1',
      template: { id: 'shipped-trivial', version: 1 },
      outcome: 'finished',
      gates: [{ step: 'delivery', decision: 'approve' }],
    });
  });

  it('writes the line once, however often the finished job is run again', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    await ok(ctx, 'step', id);
    expect(await ok(ctx, 'step', id)).toEqual(['The workflow is done.']);
    expect(ctx.runs).toHaveLength(1);
  });

  it('gives every step the effort chosen for the job, also after a gate', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-trivial',
      '--effort',
      'high',
    );
    const id = (await instance(ctx)).id;
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    await ok(ctx, 'step', id);
    expect(ctx.launches.map((l) => l.request.effort)).toEqual([
      'high',
      'high',
      'high',
      'high',
      'high',
    ]);
  });

  it('sends a step back with a comment', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-standard');
    const id = (await instance(ctx)).id;
    expect(await states(ctx)).toContain('plan:waiting');
    expect(await refused(ctx, 'gate', id, 'plan', 'rework')).toBe(
      'Say what to change: a rework needs a comment.',
    );
    await ok(ctx, 'gate', id, 'plan', 'rework', '--comment', 'Split the migration.');
    await ok(ctx, 'step', id);
    expect(ctx.launches.at(-1)?.request.prompt).toContain(
      'This step runs again. Work from this:\nSplit the migration.',
    );
  });

  it('runs a failed step again one model up, and says so', async () => {
    const ctx = await setup();
    agentReports(ctx, (step, runs) =>
      step === 'implementation' && runs === 1
        ? { outcome: 'failed', summary: 'Tests fail.' }
        : done,
    );
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    expect(ctx.launches.map((l) => l.request.model)).toEqual([
      'opus',
      'opus',
      'sonnet',
      'opus',
      'opus',
    ]);
    expect(lines).toContain('Step implementation failed: Tests fail. It runs again on opus.');
  });

  it('stops when a step ends without a report, to run it again later', async () => {
    const ctx = await setup();
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id.slice(0, 8);
    expect(ctx.launches).toHaveLength(1);
    expect((await workflow(ctx)).steps[0]).toMatchObject({ state: 'pending', runs: 1 });
    expect(lines.at(-1)).toBe(
      `The step analysis ended without a report. Run it again with: dranops step ${id}`,
    );
  });

  it('starts the session again, with the ticket, when the first launch left before it started', async () => {
    const ctx = await setup();
    // The agent CLI left at once, as when the user does not trust the folder.
    ctx.sessionStarts = false;
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    ctx.sessionStarts = true;
    agentReports(ctx, () => done);
    await ok(ctx, 'step', id);
    const [first, again, next] = ctx.launches.map((l) => l.request);
    expect(again).toMatchObject({ mode: 'start', sessionId: first?.sessionId });
    expect(again?.prompt?.startsWith('Work on ticket API-1: Rate limit')).toBe(true);
    expect(again?.prompt).toContain('Step analysis: analyse the ticket');
    expect(next?.mode).toBe('resume');
  });

  it('runs a step again when the Dranops that ran it is gone, and waits while it still runs', async () => {
    const ctx = await setup();
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    // The terminal running the step was closed: the step stays running, its runner gone.
    const leftRunning = (runner: number) =>
      ctx.store.update(workflowsSpec, (items) =>
        items.map((wf) => ({
          ...wf,
          steps: wf.steps.map((s) =>
            s.id === 'analysis' ? { ...s, state: 'running', runner } : s,
          ),
        })),
      );
    await leftRunning(ctx.pid);
    expect(await refused(ctx, 'step', id)).toBe('Step analysis is running already.');
    await leftRunning(999);
    agentReports(ctx, () => done);
    const lines = await ok(ctx, 'step', id);
    expect(lines[0]).toBe(
      'The step analysis was left running by a Dranops that has stopped: it runs again.',
    );
    expect(ctx.launches.at(1)?.request.prompt).toContain('Step analysis: analyse the ticket');
    expect((await workflow(ctx)).steps[0]).toMatchObject({ state: 'done', runner: ctx.pid });
  });

  it("takes the user's modes and models from the card as their own choices", async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    const lines = await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'Trivial fix',
      '--mode',
      'delivery=auto',
      '--step-model',
      'implementation=haiku',
    );
    expect(ctx.launches.map((l) => l.request.model)).toEqual([
      'opus',
      'opus',
      'haiku',
      'opus',
      'sonnet',
    ]);
    expect((await workflow(ctx)).steps.at(-1)).toMatchObject({ mode: 'auto', modeBy: 'user' });
    expect(lines.at(-1)).toBe('The workflow is done.');
  });

  it('runs only the steps of the scope', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-critical',
      '--scope',
      'review',
    );
    expect(
      ctx.launches.map((l) => l.request.prompt?.split('\n\n').find((p) => p.startsWith('Step '))),
    ).toEqual([expect.stringMatching(/^Step review: /)]);
    expect(await states(ctx)).toContain('review:waiting');
  });

  it('only runs the tests in a job that tests: nothing is written or committed', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-standard',
      '--scope',
      'test',
    );
    expect(ctx.launches).toHaveLength(1);
    const request = ctx.launches[0]?.request;
    expect(request?.prompt).toContain('Step unit-tests: run the tests');
    expect(request?.prompt).not.toContain('commit');
    expect(request?.permissions?.access).toBe('read');
    expect(request?.permissions?.allow).toContain('Bash(npm test)');
    expect(request?.permissions?.allow).not.toContain('Bash(git commit)');
    expect(await states(ctx)).toContain('unit-tests:done');
  });

  it('asks a job that only reviews for its findings, not to send the work back', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-trivial',
      '--scope',
      'review',
    );
    expect(ctx.launches[0]?.request.prompt).toContain('Step review: ');
    expect(ctx.launches[0]?.request.prompt).not.toContain('"rework"');
  });

  it('refuses what cannot run, before making anything', async () => {
    const ctx = await setup();
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--workflow', 'nope')).toBe(
      'No workflow template "nope": shipped-trivial (Trivial fix), shipped-standard (Standard), shipped-critical (Critical).',
    );
    expect(await refused(ctx, 'start', '--project', 'API', '--workflow', 'shipped-trivial')).toBe(
      'A workflow runs on a ticket: give --ticket.',
    );
    expect(
      await refused(
        ctx,
        'start',
        '--ticket',
        'API-1',
        '--workflow',
        'shipped-trivial',
        '--mode',
        'review=sometimes',
      ),
    ).toBe('"review=sometimes" is not a step and a mode, such as review=human.');
    expect(
      await refused(
        ctx,
        'start',
        '--ticket',
        'API-1',
        '--workflow',
        'shipped-trivial',
        '--step-model',
        'review=huge',
      ),
    ).toBe('Unknown model huge: one of haiku, sonnet, opus, fable.');
    expect(await load(ctx, instancesSpec)).toEqual([]);
    expect(ctx.launches).toEqual([]);
  });
});

describe("a master's notes", () => {
  it('reach the next step of a child following a workflow, once', async () => {
    const ctx = await setup();
    const id = '0b6f1c2e-5d4a-4e8b-9a37-2f1e6c8d9b10';
    const sent: Note = {
      id: 'note-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      text: 'SHOP-2 renamed the cart total.',
      author: 'agent',
      instanceId: id,
      ticket: 'API-1',
      to: id,
      from: 'master-1',
    };
    await ctx.store.update(notesSpec, (notes) => [...notes, sent]);
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial', '--id', id);
    const prompts = ctx.launches.map((l) => l.request.prompt ?? '');
    expect(prompts[0]).toContain(
      'The master of this feature sent these notes:\n- SHOP-2 renamed the cart total.',
    );
    expect(prompts.slice(1).some((p) => p.includes('SHOP-2 renamed'))).toBe(false);
    const [stored] = await load<Note>(ctx, notesSpec);
    expect(stored?.deliveredAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('dranops workflow', () => {
  it("shows an instance's steps, and lets the user change a mode", async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-standard');
    const id = (await instance(ctx)).id;
    expect(await ok(ctx, 'workflow', id)).toEqual([
      'Standard (shipped-standard, version 1)',
      '  analysis         auto   done     opus',
      '  plan             human  waiting  opus',
      '  implementation   auto   pending  sonnet',
      '  unit-tests       auto   pending  sonnet',
      '  review           auto   pending  opus',
      '  delivery         human  pending  sonnet',
    ]);
    expect(await ok(ctx, 'workflow', 'mode', id, 'review', 'human')).toEqual([
      'Step review is now human.',
    ]);
    expect((await workflow(ctx)).steps[4]).toMatchObject({ mode: 'human', modeBy: 'user' });
    expect(await ok(ctx, 'workflow', 'model', id, 'implementation', 'opus')).toEqual([
      'Step implementation now runs on opus.',
    ]);
    expect(await ok(ctx, 'workflow', 'skip', id, 'unit-tests')).toEqual([
      'Step unit-tests skipped.',
    ]);
  });

  it('says when an instance follows no workflow', async () => {
    const ctx = await setup();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const id = (await instance(ctx)).id;
    expect(await refused(ctx, 'step', id)).toBe(
      `Instance ${id.slice(0, 8)} (API-1) follows no workflow.`,
    );
  });
});

describe('the delivery', () => {
  const REPO = 'example-owner/web-shop';
  const BRANCH = 'feat/GH-12_fix';
  const PULL = `https://github.com/${REPO}/pull/41`;
  const listArgs = `pr list --repo ${REPO} --head ${BRANCH} --state open --json url`;
  const createArgs = `pr create --repo ${REPO} --head ${BRANCH} --title GH-12: Issue 12 --body Pushed the branch.\n\nCloses #12`;
  const commentArgs = `issue comment 12 --repo ${REPO} --body Delivered: Pushed the branch.\n\nPull request: ${PULL}`;

  async function github(pulls: unknown[], more: Record<string, string | { error: string }> = {}) {
    const issue = {
      number: 12,
      title: 'Issue 12',
      body: '',
      state: 'OPEN',
      labels: [],
      assignees: [],
      milestone: null,
      url: `https://github.com/${REPO}/issues/12`,
      createdAt: '2025-12-01T00:00:00Z',
      updatedAt: '2025-12-02T00:00:00Z',
    };
    const ctx = testContext({
      folders: ['/work/web-shop'],
      repos: { 'host /work/web-shop': '/work/web-shop' },
      branches: { 'host /work/web-shop': 'main' },
      remotes: { 'host /work/web-shop': `git@github.com:${REPO}.git` },
      gitStates: {
        'host /work/web-shop': {
          current: 'main',
          tracked: 0,
          untracked: 0,
          baseBranch: 'main',
          hasRemote: true,
          branches: [{ name: 'main', local: true, remote: true }],
          fetchedAt: '2025-12-31T00:00:00Z',
        },
      },
      wslAgents: {},
      gh: {
        [`issue list --repo ${REPO} --state open --limit 1000 --json ${GH_ISSUE_FIELDS}`]:
          JSON.stringify([issue]),
        [`issue list --repo ${REPO} --state closed --limit 100 --json ${GH_ISSUE_FIELDS}`]: '[]',
        [`pr list --repo ${REPO} --state all --limit 300 --json ${GH_PULL_FIELDS}`]: '[]',
        'api user --jq .login': 'user-a\n',
        [listArgs]: JSON.stringify(pulls),
        [createArgs]: `${PULL}\n`,
        [commentArgs]: '',
        ...more,
      },
    });
    await ok(ctx, 'project', 'add', '/work/web-shop', '--key', 'WEB');
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    agentReports(ctx, (step) =>
      step === 'delivery' ? { outcome: 'done', summary: 'Pushed the branch.' } : done,
    );
    await ok(
      ctx,
      'start',
      '--ticket',
      'GH-12',
      '--branch',
      BRANCH,
      '--workflow',
      'shipped-trivial',
      '--mode',
      'delivery=auto',
    );
    return ctx;
  }

  it('opens the pull request that closes the issue, and comments on the issue', async () => {
    const ctx = await github([]);
    expect(ctx.ghCalls.slice(-3)).toEqual([
      `host: ${listArgs}`,
      `host: ${createArgs}`,
      `host: ${commentArgs}`,
    ]);
    expect(ctx.lines.slice(-3)).toEqual([
      `Opened the pull request ${PULL}.`,
      'Commented on GH-12.',
      'The workflow is done.',
    ]);
  });

  it('keeps a pull request already open for the branch', async () => {
    const ctx = await github([{ url: PULL }]);
    expect(ctx.ghCalls.some((c) => c.includes('pr create'))).toBe(false);
    expect(ctx.lines.slice(-3)).toEqual([
      `The pull request ${PULL} is open already.`,
      'Commented on GH-12.',
      'The workflow is done.',
    ]);
  });

  it('says what could not be done, the work being delivered anyway', async () => {
    const ctx = await github([], {
      [createArgs]: { error: 'no commits between main and the branch' },
    });
    expect(ctx.lines.slice(-2)).toEqual([
      'Could not open the pull request: no commits between main and the branch. Open it by hand.',
      'The workflow is done.',
    ]);
    expect(ctx.ghCalls.some((c) => c.includes('issue comment'))).toBe(false);
  });

  it('notes the delivery on a local ticket', async () => {
    const ctx = await setup();
    agentReports(ctx, (step) =>
      step === 'delivery' ? { outcome: 'done', summary: 'Pushed the branch.' } : done,
    );
    const lines = await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-trivial',
      '--mode',
      'delivery=auto',
    );
    expect(lines.slice(-2)).toEqual(['Noted the delivery on API-1.', 'The workflow is done.']);
    expect(ctx.ghCalls).toEqual([]);
    expect(await ok(ctx, 'ticket', 'show', 'API-1')).toContain('    Delivered: Pushed the branch.');
  });
});

describe('review suggestions', () => {
  async function suggesting(): Promise<TestContext> {
    const ctx = testContext({
      folders: ['/work', '/work/api'],
      repos: { 'host /work/api': '/work/api' },
      branches: { 'host /work/api': 'main' },
      gitStates: {
        'host /work/api': {
          current: 'main',
          tracked: 0,
          untracked: 0,
          baseBranch: 'main',
          hasRemote: false,
          branches: [{ name: 'main', local: true, remote: false }],
        },
      },
      diffs: {
        'host /work/api main': {
          paths: ['src/auth/login.ts'],
          added: ['console.log(user);'],
        },
      },
      wslAgents: {},
    });
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
    agentReports(ctx, () => done);
    return ctx;
  }

  it('suggests reviews after a work step, once, and adds one when asked', async () => {
    const ctx = await suggesting();
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    const short = id.slice(0, 8);
    expect(lines.filter((l) => l.startsWith('Suggested'))).toEqual([
      `Suggested: a security review, as src/auth/login.ts touches authentication. Add it with: dranops workflow add ${short} security`,
      `Suggested: a dead-code review, as an added line logs to the console. Add it with: dranops workflow add ${short} dead-code`,
    ]);
    expect((await workflow(ctx)).suggestions).toEqual([
      { review: 'security', reason: 'src/auth/login.ts touches authentication', followed: false },
      { review: 'dead-code', reason: 'an added line logs to the console', followed: false },
    ]);
    expect(await ok(ctx, 'workflow', 'add', id, 'security')).toEqual([
      'Step security-review added before the delivery.',
    ]);
    expect((await workflow(ctx)).steps.map((s) => s.id)).toEqual([
      'analysis',
      'plan',
      'implementation',
      'review',
      'security-review',
      'delivery',
    ]);
    expect((await workflow(ctx)).suggestions?.[0]?.followed).toBe(true);
    await ok(ctx, 'workflow', 'add', id, 'dead-code');
    expect((await workflow(ctx)).steps.find((s) => s.id === 'dead-code-review')).toMatchObject({
      kind: 'custom',
      title: 'Dead-code review',
      mode: 'auto',
    });
    // The user leaves the delivery out: the job ends, its log says what was suggested and followed.
    await ok(ctx, 'workflow', 'skip', id, 'delivery');
    await ok(ctx, 'step', id);
    expect(ctx.runs[0]?.suggestions).toEqual({
      made: ['security', 'dead-code'],
      followed: ['security', 'dead-code'],
    });
  });

  it('refuses a review it does not know', async () => {
    const ctx = await suggesting();
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    expect(await refused(ctx, 'workflow', 'add', id, 'style')).toBe(
      '"style" is not a review: security, performance or dead-code.',
    );
  });
});

describe('a WSL project run by the Windows agent CLI', () => {
  it('makes the editing steps human, and says why', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: ['\\\\wsl.localhost\\Ubuntu\\home\\user\\app'],
      repos: { 'wsl:Ubuntu /home/user/app': '/home/user/app' },
      wslAgents: {},
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/app', '--agent-side', 'windows');
    await ok(ctx, 'ticket', 'add', '--project', 'APP', '--title', 'Fix it');
    agentReports(ctx, () => done);
    // The launch card says it before the start.
    const preview = JSON.parse(
      (
        await ok(
          ctx,
          'start',
          '--ticket',
          'APP-1',
          '--workflow',
          'shipped-trivial',
          '--dry-run',
          '--json',
        )
      ).join('\n'),
    ) as { warnings: string[] };
    expect(preview.warnings).toContain(
      'The Windows agent CLI asks before it changes a file inside WSL. Its editing steps wait for you.',
    );
    const lines = await ok(ctx, 'start', '--ticket', 'APP-1', '--workflow', 'shipped-trivial');
    expect(lines).toContain(
      'Warning: the Windows agent CLI asks before it changes a file inside WSL, so implementation waits for you.',
    );
    expect((await workflow(ctx)).steps.find((s) => s.id === 'implementation')).toMatchObject({
      mode: 'human',
      modeBy: 'engine',
    });
  });
});

describe('the trace of each step', () => {
  it('gives each step its cost, and leaves its summary on the ticket', async () => {
    const statusFiles: Record<string, StatusFile> = {};
    const ctx = testContext({ folders: ['/work', '/work/api'], statusFiles });
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
    agentReports(ctx, () => done);
    const reported = ctx.duringLaunch;
    // The figure the status line gives at the end of each step: each step is
    // its own process, which counts from zero.
    const figures = [0.5, 0.8, 0.2, 0.6];
    let launch = 0;
    ctx.duringLaunch = async (request, instanceId) => {
      await reported?.(request, instanceId);
      statusFiles[request.sessionId] = {
        session: request.sessionId,
        ts: '2026-01-01T00:00:00.000Z',
        costUsd: figures[launch++] ?? 0,
      };
    };
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    expect((await workflow(ctx)).steps.map((s) => s.costUsd)).toEqual([
      0.5,
      0.8,
      0.2,
      0.6,
      undefined,
    ]);
    expect(await ok(ctx, 'workflow', id)).toContain(
      '  analysis         auto   done     opus    $0.50',
    );
    const notes = await load<Note>(ctx, notesSpec);
    expect(notes.map((n) => [n.ticket, n.author, n.text])).toEqual([
      ['API-1', 'agent', 'analysis (auto, opus): Done.'],
      ['API-1', 'agent', 'plan (auto, opus): Done.'],
      ['API-1', 'agent', 'implementation (auto, sonnet): Done.'],
      ['API-1', 'agent', 'review (auto, opus): Done.'],
    ]);
    // The job's cost in the run log is the sum of its steps.
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    await ok(ctx, 'step', id);
    expect(ctx.runs[0]?.costUsd).toBe(2.1);
  });

  it("ends a step's process once its turn is over, not as soon as it reports", async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    const reported = ctx.duringLaunch;
    const seen: boolean[] = [];
    ctx.duringLaunch = async (request, instanceId, stop) => {
      await reported?.(request, instanceId, stop);
      // The agent writes its last message after the report.
      for (let i = 0; i < 10; i++) {
        await ctx.sleep(1000);
        seen.push(stop?.aborted ?? false);
      }
      ctx.emit(request.sessionId, [{ event: 'Stop', ts: ctx.now() }]);
      while (stop !== undefined && !stop.aborted) await ctx.sleep(1000);
    };
    await ok(
      ctx,
      'start',
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-trivial',
      '--scope',
      'review',
    );
    expect(seen.every((aborted) => !aborted)).toBe(true);
    expect(await states(ctx)).toContain('review:done');
  });

  it('says on the ticket that a review sent the work back, and on which model it runs again', async () => {
    const ctx = await setup();
    agentReports(ctx, (step, runs) =>
      step === 'review' && runs === 1 ? { outcome: 'rework', summary: 'A case is missing.' } : done,
    );
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const said =
      'review (auto, opus) sent the work back to implementation: A case is missing. It runs again on opus.';
    expect(lines).toContain(said);
    expect((await load<Note>(ctx, notesSpec)).map((n) => n.text)).toContain(said);
    expect(ctx.launches.map((l) => l.request.model)).toEqual([
      'opus',
      'opus',
      'sonnet',
      'opus',
      'opus',
      'opus',
    ]);
  });

  it('says on the ticket that a failed step runs again on a more capable model', async () => {
    const ctx = await setup();
    agentReports(ctx, (step, runs) =>
      step === 'implementation' && runs === 1
        ? { outcome: 'failed', summary: 'The tests do not pass.' }
        : done,
    );
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const notes = await load<Note>(ctx, notesSpec);
    expect(notes.map((n) => n.text)).toContain(
      'implementation failed on sonnet: The tests do not pass. It runs again on opus.',
    );
  });
});

describe('permission requests', () => {
  it('counts on each step the permission requests it still met, for the run log', async () => {
    const ctx = await setup();
    agentReports(ctx, () => done);
    const reported = ctx.duringLaunch;
    ctx.duringLaunch = async (request, instanceId) => {
      const running = (await workflow(ctx)).steps.find((s) => s.state === 'running');
      if (running?.id === 'implementation') {
        ctx.emit(request.sessionId, [
          { event: 'PermissionRequest', ts: ctx.now(), tool: 'Bash' },
          { event: 'PermissionRequest', ts: ctx.now(), tool: 'Bash' },
        ]);
      }
      await reported?.(request, instanceId);
    };
    await ok(ctx, 'start', '--ticket', 'API-1', '--workflow', 'shipped-trivial');
    const id = (await instance(ctx)).id;
    expect((await workflow(ctx)).steps.map((s) => s.permissionRequests)).toEqual([
      undefined,
      undefined,
      2,
      undefined,
      undefined,
    ]);
    await ok(ctx, 'gate', id, 'delivery', 'approve');
    await ok(ctx, 'step', id);
    expect(ctx.runs[0]?.steps.find((s) => s.id === 'implementation')).toMatchObject({
      permissionRequests: 2,
    });
  });
});
