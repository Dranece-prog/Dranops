import { HOST, instancesSpec, type Instance, type SessionFacts } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext, type TestSetup } from '../testing.js';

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

function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return { sessionId, environment: HOST, alive: false, midTurn: false, ...extra };
}

async function withTicket(extra: TestSetup = {}): Promise<TestContext> {
  const ctx = testContext({ folders: ['/work', '/work/api'], ...extra });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  return ctx;
}

describe('start', () => {
  it('creates an instance tied to the ticket and launches the agent in its project', async () => {
    const ctx = await withTicket();
    const lines = await ok(ctx, 'start', '--ticket', 'api-1', '--model', 'sonnet');
    const [instance] = await instances(ctx);
    expect(instance).toMatchObject({ ticket: { id: 'API-1' }, cwd: '/work/api', state: 'active' });
    expect(ctx.launches).toMatchObject([
      {
        request: { mode: 'start', sessionId: instance?.sessionIds[0], model: 'sonnet' },
        cwd: '/work/api',
        instanceId: instance?.id,
      },
    ]);
    expect(ctx.launches[0]?.request.prompt).toMatch(
      /^Work on ticket API-1: Rate limit\n[\s\S]*carry it out/,
    );
    expect(lines.at(-1)).toBe(
      `Session closed. Resume it with: dranops resume ${instance?.id ?? ''}`,
    );
  });

  it("wraps the user's own request with the ticket", async () => {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--ticket', 'API-1', '--prompt', 'Only review it.');
    expect(ctx.launches[0]?.request.prompt).toMatch(
      /^This session is about ticket API-1: [\s\S]*Only review it\.$/,
    );
  });

  it('starts where the user is without a project', async () => {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--prompt', 'hello');
    expect(ctx.launches[0]).toMatchObject({ cwd: '/work', request: { prompt: 'hello' } });
  });

  it('leaves no instance behind when the agent cannot start', async () => {
    const ctx = await withTicket({ launchError: 'The agent CLI is not on the PATH.' });
    expect(await refused(ctx, 'start', '--project', 'API')).toBe(
      'The agent CLI is not on the PATH.',
    );
    expect(await instances(ctx)).toEqual([]);
  });
});

describe('resume and put aside', () => {
  async function started(): Promise<{ ctx: TestContext; instance: Instance }> {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const [instance] = await instances(ctx);
    if (!instance) throw new Error('no instance');
    return { ctx, instance };
  }

  it('resumes the newest id of a conversation that moved', async () => {
    const { ctx, instance } = await started();
    const first = instance.sessionIds[0] ?? '';
    ctx.sessions = [facts(first, { continuedIn: 'moved-id' }), facts('moved-id')];
    await ok(ctx, 'resume', 'API-1');
    expect(ctx.launches.at(-1)?.request).toEqual({ mode: 'resume', sessionId: 'moved-id' });
    expect((await instances(ctx))[0]?.sessionIds).toEqual([first, 'moved-id']);
  });

  it('starts again a session that never wrote anything', async () => {
    const { ctx, instance } = await started();
    await ok(ctx, 'resume', instance.id);
    expect(ctx.launches.at(-1)?.request).toEqual({
      mode: 'start',
      sessionId: instance.sessionIds[0],
    });
  });

  it('refuses to touch an instance whose session runs', async () => {
    const { ctx, instance } = await started();
    ctx.sessions = [facts(instance.sessionIds[0] ?? '', { alive: true })];
    expect(await refused(ctx, 'resume', 'API-1')).toBe('Its session is already running.');
    expect(await refused(ctx, 'sleep', 'API-1')).toBe(
      'Its session is still running: close it first.',
    );
    expect(await refused(ctx, 'forget', 'API-1')).toBe(
      'Its session is still running: close it first.',
    );
  });

  it('sleeps, archives and forgets', async () => {
    const { ctx } = await started();
    await ok(ctx, 'sleep', 'API-1');
    expect((await instances(ctx))[0]?.state).toBe('sleeping');
    await ok(ctx, 'archive', 'API-1');
    expect((await instances(ctx))[0]?.state).toBe('archived');
    await ok(ctx, 'forget', 'API-1');
    expect(await instances(ctx)).toEqual([]);
  });
});

describe('instances in the session list', () => {
  it('lists a new instance at once, with its ticket, even before any transcript', async () => {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const [header, row] = await ok(ctx, 'sessions');
    expect(header).toMatch(/^STATUS +PROJECT +INSTANCE +TICKET +AGE +SESSION +TITLE$/);
    expect(row).toMatch(/^\. ended +API +id-\d+ +API-1 /);
  });

  it('hides archived instances unless --all, and shows sleeping ones', async () => {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--ticket', 'API-1');
    await ok(ctx, 'sleep', 'API-1');
    expect((await ok(ctx, 'sessions'))[1]).toMatch(/^z sleeping/);
    await ok(ctx, 'archive', 'API-1');
    expect(await ok(ctx, 'sessions')).toEqual(['No agent sessions.']);
    expect((await ok(ctx, 'sessions', '--all'))[1]).toMatch(/^# archived/);
  });

  it('remembers the new id of a conversation that moved', async () => {
    const ctx = await withTicket();
    await ok(ctx, 'start', '--ticket', 'API-1');
    const first = (await instances(ctx))[0]?.sessionIds[0] ?? '';
    ctx.sessions = [facts(first, { continuedIn: 'moved-id' }), facts('moved-id', { alive: true })];
    const lines = await ok(ctx, 'sessions');
    expect(lines).toHaveLength(2);
    expect((await instances(ctx))[0]?.sessionIds).toEqual([first, 'moved-id']);
  });
});

describe('language of automatic prompts', () => {
  it('is English until the user chooses French', async () => {
    const ctx = await withTicket();
    expect(await ok(ctx, 'config')).toEqual(['language  en']);
    await ok(ctx, 'config', 'language', 'fr');
    expect(await ok(ctx, 'config', 'language')).toEqual(['language  fr']);
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.launches[0]?.request.prompt).toMatch(/^Traite le ticket API-1 : Rate limit/);
  });

  it('refuses an unknown language', async () => {
    const ctx = await withTicket();
    expect(await refused(ctx, 'config', 'language', 'de')).toBe(
      'Unknown language "de": use en or fr.',
    );
  });
});
