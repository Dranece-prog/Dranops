import { MODELS } from '@dranops/agent-claude';
import {
  instancesSpec,
  reportStep,
  workflowsSpec,
  type Instance,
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
