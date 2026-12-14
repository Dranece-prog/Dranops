import os from 'node:os';
import path from 'node:path';

import { HOST, instancesSpec, type Instance, type SessionFacts } from '@dranops/core';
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
  expect(await run(argv, ctx)).toBe(1);
  return ctx.errors.join(' / ');
}

async function instances(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const FOLDER = '/data/free/orchestrator';
const USER_AGENTS = path.join(os.homedir(), '.claude', 'agents');
const OWN = {
  [path.join(USER_AGENTS, 'orchestrator.md')]:
    '---\nname: orchestrator\ndescription: Mine.\n---\n\nYou are mine.\n',
};

describe('orchestrator', () => {
  it('starts the one orchestrator in its folder of the data directory, reading only', async () => {
    const ctx = testContext({ folders: ['/work'] });
    const lines = await ok(ctx, 'orchestrator');
    const [instance] = await instances(ctx);
    expect(instance).toMatchObject({
      role: 'orchestrator',
      projectIds: [],
      cwd: FOLDER,
      environment: HOST,
      state: 'active',
    });
    expect(instance?.ticket).toBeUndefined();
    expect(ctx.launches).toHaveLength(1);
    expect(ctx.launches[0]).toMatchObject({
      cwd: FOLDER,
      instanceId: instance?.id,
      request: { mode: 'start', role: 'orchestrator', agent: 'orchestrator' },
    });
    expect(lines).toContain(
      `Orchestrator ${(instance?.id ?? '').slice(0, 8)} starting in ${FOLDER}: it reads and proposes, and never changes a file.`,
    );
  });

  it('runs on the role’s own definition when the user has none, on the cheapest adequate model', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'orchestrator');
    const given = ctx.launches[0]?.request.agents?.orchestrator;
    expect(given?.prompt).toContain('propose_dispatch');
    expect(given?.model).toBe('sonnet');
    expect(given?.tools).toBeUndefined();
  });

  it('runs as the user’s own orchestrator when they have one', async () => {
    const ctx = testContext({ folders: ['/work'], agentFiles: OWN });
    await ok(ctx, 'orchestrator');
    expect(ctx.launches[0]?.request).toMatchObject({ role: 'orchestrator', agent: 'orchestrator' });
    expect(ctx.launches[0]?.request.agents).toBeUndefined();
  });

  it('takes the id the desktop app gives, a model and an effort', async () => {
    const ctx = testContext({ folders: ['/work'] });
    const id = '0b6f1c2e-5d4a-4e8b-9a37-2f1e6c8d9b10';
    await ok(ctx, 'orchestrator', '--id', id, '--model', 'haiku', '--effort', 'low');
    expect((await instances(ctx))[0]?.id).toBe(id);
    expect(ctx.launches[0]?.request).toMatchObject({ model: 'haiku', effort: 'low' });
  });

  it('opens the same orchestrator again rather than start a second, still reading only', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'orchestrator');
    const [first] = await instances(ctx);
    const session = first?.sessionIds[0] ?? '';
    ctx.sessions.push({ sessionId: session, environment: HOST, alive: false, midTurn: false });
    await ok(ctx, 'orchestrator');
    expect(await instances(ctx)).toHaveLength(1);
    expect(ctx.launches[1]?.request).toMatchObject({
      mode: 'resume',
      sessionId: session,
      role: 'orchestrator',
    });
  });

  it('refuses to open it while its session runs', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'orchestrator');
    const [first] = await instances(ctx);
    const running: SessionFacts = {
      sessionId: first?.sessionIds[0] ?? '',
      environment: HOST,
      alive: true,
      midTurn: false,
    };
    ctx.sessions.push(running);
    expect(await refused(ctx, 'orchestrator')).toBe('Its session is already running.');
    expect(ctx.launches).toHaveLength(1);
  });

  it('starts a new one once the old one is archived', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'orchestrator');
    const [first] = await instances(ctx);
    await ok(ctx, 'archive', (first?.id ?? '').slice(0, 8));
    await ok(ctx, 'orchestrator');
    const all = await instances(ctx);
    expect(all.map((i) => i.state)).toEqual(['archived', 'active']);
    expect(all[1]?.cwd).toBe(FOLDER);
  });

  it('keeps its restrictions when resumed as any instance', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'orchestrator');
    const [first] = await instances(ctx);
    await ok(ctx, 'resume', (first?.id ?? '').slice(0, 8));
    expect(ctx.launches[1]?.request).toMatchObject({ role: 'orchestrator' });
    // The agent CLI forgets the definitions given at launch: they are given again.
    expect(ctx.launches[1]?.request.agents?.orchestrator?.prompt).toContain('propose_dispatch');
  });
});
