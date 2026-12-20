import { HOST, instancesSpec, wsl, type Instance, type SessionFacts } from '@dranops/core';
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

const OUTSIDE = '5f2c9a1e-0b7d-4c3e-8a6f-1d2e3f4a5b6c';

function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return {
    sessionId,
    environment: HOST,
    cwd: '/work/api/src',
    alive: true,
    pids: [4242],
    midTurn: false,
    ...extra,
  };
}

async function withProject(extra: TestSetup = {}): Promise<TestContext> {
  const ctx = testContext({
    folders: ['/work', '/work/api', '/work/api/src'],
    sessions: [facts(OUTSIDE)],
    ...extra,
  });
  await ok(ctx, 'project', 'add', '/work/api');
  await ok(ctx, 'ticket', 'add', '--project', 'API', '--title', 'Rate limit');
  return ctx;
}

describe('adopt', () => {
  it('makes an instance of a session started outside Dranops, on a ticket', async () => {
    const ctx = await withProject();
    expect(await ok(ctx, 'adopt', OUTSIDE.slice(0, 6), '--ticket', 'API-1')).toEqual([
      'Instance id-2 adopted: session 5f2c9a1e, project API, ticket API-1.',
      'It runs in another terminal: dranops focus id-2 brings that window to the front. Once it is closed there, dranops resume id-2 continues it here.',
    ]);
    expect(await instances(ctx)).toEqual([
      {
        id: 'id-2',
        projectIds: ['id-1'],
        ticket: { source: 'local', id: 'API-1' },
        sessionIds: [OUTSIDE],
        environment: HOST,
        cwd: '/work/api/src',
        folders: [{ projectId: 'id-1', path: '/work/api/src', worktree: false }],
        state: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeenAt: '2026-01-01T00:00:00.000Z',
        adopted: true,
      },
    ]);
  });

  it('adopts an ended session, to resume it in Dranops', async () => {
    const ctx = await withProject({ sessions: [facts(OUTSIDE, { alive: false, pids: [] })] });
    expect(await ok(ctx, 'adopt', OUTSIDE.slice(0, 8))).toEqual([
      'Instance id-2 adopted: session 5f2c9a1e, project API.',
      'Continue it here with: dranops resume id-2',
    ]);
    await ok(ctx, 'resume', 'id-2');
    expect(ctx.launches.map((l) => [l.request.mode, l.request.sessionId])).toEqual([
      ['resume', OUTSIDE],
    ]);
  });

  it('refuses to resume an adopted session still running elsewhere, and says what to do', async () => {
    const ctx = await withProject();
    await ok(ctx, 'adopt', OUTSIDE.slice(0, 8));
    expect(await refused(ctx, 'resume', 'id-2')).toBe(
      'Its session still runs in another terminal: dranops focus id-2 brings that window to the front. Close it there, then resume it.',
    );
    expect(ctx.launches).toEqual([]);
  });

  it('refuses a session already owned, an unknown or ambiguous prefix', async () => {
    const other = '5f2c0000-0000-4000-8000-000000000000';
    const ctx = await withProject({ sessions: [facts(OUTSIDE), facts(other)] });
    expect(await refused(ctx, 'adopt', 'abcd')).toBe('No session starts with "abcd".');
    expect(await refused(ctx, 'adopt', '5f2c')).toBe(
      '"5f2c" matches 2 sessions; give more characters.',
    );
    await ok(ctx, 'adopt', '5f2c9');
    expect(await refused(ctx, 'adopt', '5f2c9')).toBe(
      `Session ${OUTSIDE} already belongs to instance id-2.`,
    );
  });

  it('needs a session', async () => {
    const ctx = await withProject();
    expect(await run(['adopt'], ctx)).toBe(2);
  });
});

describe('focus', () => {
  it("brings an instance's session window to the front", async () => {
    const ctx = await withProject({ focus: 'front' });
    await ok(ctx, 'adopt', OUTSIDE.slice(0, 8));
    expect(await ok(ctx, 'focus', 'id-2')).toEqual(['The window of session 5f2c9a1e is in front.']);
    expect(ctx.focusCalls).toEqual([4242]);
  });

  it('takes a session that belongs to no instance', async () => {
    const ctx = await withProject({ focus: 'front' });
    expect(await ok(ctx, 'focus', OUTSIDE.slice(0, 8))).toEqual([
      'The window of session 5f2c9a1e is in front.',
    ]);
  });

  it('says why it could not', async () => {
    const cases: [TestSetup, string][] = [
      [{ focus: 'no-window' }, 'No window was found for session 5f2c9a1e.'],
      [
        { focus: 'refused' },
        'The system did not let the window of session 5f2c9a1e come to the front.',
      ],
      [{ focus: 'failed' }, 'The window of session 5f2c9a1e could not be looked for.'],
      [{}, 'Bringing a window to the front works on Windows, macOS and Linux only.'],
      [
        { focus: 'no-tool' },
        'Bringing a window to the front on Linux needs wmctrl, in an X11 session.',
      ],
      [
        { focus: 'front', sessions: [facts(OUTSIDE, { environment: wsl('Ubuntu') })] },
        `Session ${OUTSIDE} runs inside WSL: its window cannot be found from Windows.`,
      ],
    ];
    for (const [setup, message] of cases) {
      const ctx = await withProject(setup);
      expect(await refused(ctx, 'focus', OUTSIDE.slice(0, 8))).toBe(message);
    }
  });

  it('refuses a session that does not run', async () => {
    const ctx = await withProject({
      focus: 'front',
      sessions: [facts(OUTSIDE, { alive: false, pids: [] })],
    });
    await ok(ctx, 'adopt', OUTSIDE.slice(0, 8));
    expect(await refused(ctx, 'focus', 'id-2')).toBe(`Session ${OUTSIDE} is not running.`);
  });
});
