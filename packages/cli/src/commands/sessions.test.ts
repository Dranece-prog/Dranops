import { HOST, wsl, type HookEvent, type SessionFacts } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext } from '../testing.js';
import { formatAge } from './sessions.js';

const NOW = '2026-01-01T00:00:00.000Z';
const ago = (s: number) => new Date(Date.parse(NOW) - s * 1000).toISOString();

function facts(id: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return { sessionId: id, environment: HOST, alive: true, midTurn: false, ...extra };
}

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

function machine(): TestContext {
  return testContext({
    folders: ['/work/api'],
    repos: { 'host /work/api': '/work/api' },
    sessions: [
      facts('aaaa1111-x', { cwd: '/work/api/src', title: 'Rate limit', lastAnswerAt: ago(300) }),
      facts('bbbb2222-x', {
        midTurn: true,
        pendingQuestion: { tool: 'AskUserQuestion', since: ago(120) },
        title: 'Pick a name',
      }),
      facts('cccc3333-x', { alive: false, title: 'Old work', lastActivityAt: ago(3600) }),
    ],
  });
}

describe('formatAge', () => {
  it.each([
    [ago(45), '45s'],
    [ago(12 * 60), '12m'],
    [ago(3 * 3600), '3h'],
    [ago(2 * 86400), '2d'],
    [undefined, ''],
  ])('%s → %s', (since, text) => {
    expect(formatAge(since, NOW)).toBe(text);
  });
});

describe('sessions command', () => {
  it('reads the hook events of a session: a permission shows with its tool', async () => {
    const ctx = testContext({
      sessions: [
        facts('dddd4444-x', { midTurn: true, lastActivityAt: ago(31), title: 'Write it' }),
      ],
      events: {
        'dddd4444-x': [
          { event: 'UserPromptSubmit', ts: ago(32) },
          { event: 'PreToolUse', ts: ago(31), tool: 'Write', toolUseId: 't' },
          { event: 'PermissionRequest', ts: ago(30), tool: 'Write' },
        ],
      },
    });
    expect(await ok(ctx, 'sessions')).toEqual([
      'STATUS              PROJECT  AGE  SESSION   TITLE',
      'p permission Write           30s  dddd4444  Write it',
    ]);
    expect(ctx.cleanups()).toBe(1);
  });

  it('lists live sessions, what needs you first, with project and age', async () => {
    const ctx = machine();
    await ok(ctx, 'project', 'add', '/work/api');
    expect(await ok(ctx, 'sessions')).toEqual([
      'STATUS                      PROJECT  AGE  SESSION   TITLE',
      '? question AskUserQuestion           2m   bbbb2222  Pick a name',
      '* unread                    API      5m   aaaa1111  Rate limit',
    ]);
  });

  it('includes ended sessions with --all', async () => {
    const lines = await ok(machine(), 'sessions', '--all');
    expect(lines.at(-1)).toBe('. ended                              1h   cccc3333  Old work');
  });

  it('says so when there is nothing', async () => {
    expect(await ok(testContext(), 'sessions')).toEqual(['No agent sessions.']);
  });

  it('outputs JSON with status and project', async () => {
    const ctx = machine();
    await ok(ctx, 'project', 'add', '/work/api');
    const parsed = JSON.parse((await ok(ctx, 'sessions', '--json')).join('\n')) as unknown[];
    expect(parsed).toMatchObject([
      { sessionId: 'bbbb2222-x', status: 'needs-you:question' },
      { sessionId: 'aaaa1111-x', status: 'unread', project: 'API' },
    ]);
  });

  it('redraws in place in watch mode until stopped', async () => {
    const ctx = testContext({ sessions: [facts('aaaa1111-x')], watchRefreshes: 3 });
    const lines = await ok(ctx, 'sessions', '--watch');
    expect(ctx.sleeps()).toBe(3);
    expect(lines[0]).toBe('\x1b[2J');
    expect(lines.slice(1).every((l) => l.startsWith('\x1b[H') && l.endsWith('\x1b[J'))).toBe(true);
    expect(lines).toHaveLength(4);
  });
});

describe('watch redraw', () => {
  it('clears every screen line, blank ones included', async () => {
    // Seen on a real terminal: the footer stayed behind when a session appeared.
    const ctx = testContext({ sessions: [facts('aaaa1111-x')] });
    const frame = (await ok(ctx, 'sessions', '--watch'))[1] ?? '';
    const screenLines = frame.slice('\x1b[H'.length, -'\x1b[J'.length).split('\n');
    expect(screenLines.filter((l) => !l.endsWith('\x1b[K'))).toEqual([]);
  });
});

describe('seen command', () => {
  it('turns an unread session into idle', async () => {
    const ctx = machine();
    expect(await ok(ctx, 'seen', 'aaaa')).toEqual(['Marked 1 session(s) as seen.']);
    const lines = await ok(ctx, 'sessions');
    expect(lines.find((l) => l.includes('aaaa1111'))).toMatch(/^- idle/);
  });

  it('refuses a prefix that is too short or matches nothing', async () => {
    const ctx = machine();
    expect(await run(['seen', 'aa'], ctx)).toBe(1);
    expect(ctx.errors.at(-1)).toBe(
      'No live session starts with "aa" (give at least 4 characters).',
    );
  });
});

describe('sessions of WSL projects', () => {
  const ubuntuProject = () =>
    testContext({
      distros: ['Ubuntu'],
      folders: [String.raw`\\wsl.localhost\Ubuntu\home\user\app`],
      repos: { 'wsl:Ubuntu /home/user/app': '/home/user/app' },
      sessions: [
        // The Windows agent CLI working on the WSL project records a UNC path.
        facts('dddd4444-x', {
          cwd: String.raw`\\wsl.localhost\Ubuntu\home\user\app\src`,
          title: 'From Windows',
          lastAnswerAt: ago(60),
        }),
        // The agent CLI running inside the distribution records a Linux path.
        facts('eeee5555-x', {
          environment: wsl('Ubuntu'),
          cwd: '/home/user/app',
          title: 'Inside WSL',
          lastAnswerAt: ago(120),
        }),
      ],
    });

  it('attaches both kinds of sessions to the WSL project', async () => {
    const ctx = ubuntuProject();
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/app');
    const lines = await ok(ctx, 'sessions');
    expect(lines.filter((l) => l.includes(' APP '))).toHaveLength(2);
  });

  it('says when a distribution with projects is stopped', async () => {
    const ctx = ubuntuProject();
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/app');
    ctx.sessions = [];
    (ctx as { runningDistros: () => Promise<readonly string[]> }).runningDistros = () =>
      Promise.resolve([]);
    expect(await ok(ctx, 'sessions')).toEqual([
      'No agent sessions.',
      '',
      'WSL distribution Ubuntu is stopped: sessions running inside it are not shown.',
    ]);
  });
});

describe('watch command', () => {
  const T0 = Date.parse(NOW);
  const at = (s: number) => new Date(T0 + s * 1000).toISOString();
  const clock = (s: number) => new Date(T0 + s * 1000).toTimeString().slice(0, 8);

  it('prints one line once a wait has held 5 s, never for what was there at startup', async () => {
    const busy: HookEvent[] = [{ event: 'UserPromptSubmit', ts: at(-1) }];
    const ctx = testContext({
      clockStep: 1000,
      watchRefreshes: 12,
      sessions: [
        facts('aaaa1111-x', { midTurn: true, lastActivityAt: at(0), title: 'Busy' }),
        facts('bbbb2222-x', { lastAnswerAt: at(-60), title: 'Already unread' }),
      ],
      events: { 'aaaa1111-x': busy },
      onSleep: (second) => {
        // At 3 s the busy session asks for a permission and waits.
        if (second === 3) busy.push({ event: 'PermissionRequest', ts: at(3), tool: 'Bash' });
      },
    });
    const lines = await ok(ctx, 'watch', '--bell');
    expect(lines.slice(1)).toEqual([`${clock(8)}  p permission Bash  aaaa1111 Busy\x07`]);
  });
});
