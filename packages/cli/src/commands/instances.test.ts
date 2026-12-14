import {
  HOST,
  instancesSpec,
  type GitState,
  type Instance,
  type SessionFacts,
} from '@dranops/core';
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

/** These tests are not about git: the fake has no state for them and says so. */
const notWarning = (line: string): boolean => !line.startsWith('Warning:');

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
  it('takes the id of the new instance when given, as the desktop app does', async () => {
    const ctx = await withTicket();
    const id = '0b6f1c2e-5d4a-4e8b-9a37-2f1e6c8d9b10';
    await ok(ctx, 'start', '--ticket', 'API-1', '--id', id);
    expect((await instances(ctx))[0]?.id).toBe(id);
    expect(ctx.launches[0]?.instanceId).toBe(id);
  });

  it('refuses an id that is not a UUID, or one already taken, before anything starts', async () => {
    const ctx = await withTicket();
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--id', 'mine')).toBe(
      '"mine" is not an instance id (a UUID).',
    );
    const id = '0b6f1c2e-5d4a-4e8b-9a37-2f1e6c8d9b10';
    await ok(ctx, 'start', '--ticket', 'API-1', '--id', id, '--no-branch');
    expect(await refused(ctx, 'start', '--project', 'API', '--id', id)).toBe(
      'An instance with the id 0b6f1c2e-5d4a-4e8b-9a37-2f1e6c8d9b10 already exists.',
    );
    expect(await instances(ctx)).toHaveLength(1);
    expect(ctx.launches).toHaveLength(1);
  });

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

  it('starts a free session in a neutral folder of its own, with no project', async () => {
    const ctx = await withTicket();
    const lines = await ok(ctx, 'start', '--free', '--prompt', 'Sketch a plan.');
    const [instance] = await instances(ctx);
    const folder = `/data/free/${(instance?.id ?? '').slice(0, 8)}`;
    expect(instance).toMatchObject({ projectIds: [], cwd: folder, state: 'active' });
    expect(instance?.ticket).toBeUndefined();
    expect(ctx.launches[0]).toMatchObject({ cwd: folder, request: { prompt: 'Sketch a plan.' } });
    expect(ctx.freeFolders).toEqual([folder]);
    expect(lines.filter((l) => l.startsWith('Instance '))).toEqual([
      `Instance ${(instance?.id ?? '').slice(0, 8)} starting in ${folder}`,
    ]);
  });

  it('refuses a free session with a project or a ticket', async () => {
    const ctx = await withTicket();
    expect(await refused(ctx, 'start', '--free', '--project', 'API')).toBe(
      '--free starts without a project or a ticket: leave out --project, --ticket and --add-project.',
    );
    expect(await refused(ctx, 'start', '--free', '--ticket', 'API-1')).toMatch(/^--free starts/);
    expect(ctx.freeFolders).toEqual([]);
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

describe('start on a WSL project', () => {
  const ROOT = String.raw`\\wsl.localhost\Ubuntu\home\user\my app`;
  const TOOLS = { agent: '/home/user/bin/claude', node: '/home/user/bin/node', nodeMajor: 22 };

  async function wslProject(extra: TestSetup = {}, ...addArgs: string[]): Promise<TestContext> {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: [ROOT],
      repos: { 'wsl:Ubuntu /home/user/my app': '/home/user/my app' },
      ...extra,
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/my app', ...addArgs);
    await ok(ctx, 'ticket', 'add', '--project', 'MYAPP', '--title', 'Fix it');
    return ctx;
  }

  it("runs the distribution's agent CLI by default, in the Linux folder", async () => {
    const ctx = await wslProject({ wslAgents: { Ubuntu: TOOLS } });
    await ok(ctx, 'start', '--ticket', 'MYAPP-1');
    expect(ctx.launches).toMatchObject([
      {
        environment: { kind: 'wsl', distro: 'Ubuntu' },
        cwd: '/home/user/my app',
        wsl: { agent: TOOLS.agent, node: TOOLS.node },
      },
    ]);
    expect((await instances(ctx))[0]).toMatchObject({
      environment: { kind: 'wsl', distro: 'Ubuntu' },
      cwd: '/home/user/my app',
    });
  });

  it('runs the Windows agent CLI in the UNC folder when the distribution has none', async () => {
    const ctx = await wslProject();
    const lines = (await ok(ctx, 'start', '--ticket', 'MYAPP-1')).filter(notWarning);
    expect(lines[1]).toMatch(/^Note: Windows git refuses a repository owned by a Linux user/);
    expect(lines[2]).toBe(
      'Note: the Windows agent CLI treats files inside a distribution as sensitive and does not change them unless you approve each change; the agent CLI of the distribution has no such limit.',
    );
    expect(ctx.launches).toMatchObject([{ environment: HOST, cwd: ROOT }]);
    expect(ctx.launches[0]?.wsl).toBeUndefined();
  });

  it('says which projects of the ticket are left out, being on the other side', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: [ROOT, '/work', '/work/api'],
      wslAgents: { Ubuntu: TOOLS },
    });
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/my app');
    await ok(ctx, 'ticket', 'add', '--project', 'API', '--project', 'MYAPP', '--title', 'Both');
    const lines = await ok(ctx, 'start', '--ticket', 'API-1', '--no-branch');
    expect(lines).toContain(
      'Warning: MYAPP is not on the side this session runs on and is left out: start another instance with --ticket API-1 --project MYAPP.',
    );
    expect(ctx.launches).toHaveLength(1);
    expect(ctx.launches[0]?.request.extraDirs).toBeUndefined();
  });

  it('follows the side the project chose', async () => {
    const ctx = await wslProject({ wslAgents: { Ubuntu: TOOLS } }, '--agent-side', 'windows');
    await ok(ctx, 'start', '--project', 'MYAPP');
    expect(ctx.launches).toMatchObject([{ environment: HOST, cwd: ROOT }]);
  });

  it('says what is missing when the chosen WSL side cannot run', async () => {
    const ctx = await wslProject({}, '--agent-side', 'wsl');
    expect(await refused(ctx, 'start', '--project', 'MYAPP')).toBe(
      'Could not reach the WSL distribution Ubuntu.',
    );
    const noAgent = await wslProject(
      { wslAgents: { Ubuntu: { node: '/usr/bin/node', nodeMajor: 20 } } },
      '--agent-side',
      'wsl',
    );
    expect(await refused(noAgent, 'start', '--project', 'MYAPP')).toMatch(
      /^The agent CLI "claude" was not found in Ubuntu .* Install it there\. Or run this project's sessions with the Windows agent CLI: dranops project set MYAPP --agent-side windows$/,
    );
    const oldNode = await wslProject({
      wslAgents: { Ubuntu: { ...TOOLS, node: '/usr/bin/node', nodeMajor: 12 } },
    });
    expect(await refused(oldNode, 'start', '--project', 'MYAPP')).toMatch(
      /^Node\.js 18 or later is needed in Ubuntu to report session events \(found \/usr\/bin\/node, version 12\)\./,
    );
    expect(await instances(oldNode)).toEqual([]);
    expect(oldNode.launches).toEqual([]);
  });

  it('resumes on the side it started', async () => {
    const ctx = await wslProject({ wslAgents: { Ubuntu: TOOLS } });
    await ok(ctx, 'start', '--project', 'MYAPP');
    await ok(ctx, 'resume', (await instances(ctx))[0]?.id ?? '');
    expect(ctx.launches[1]).toMatchObject({
      request: { mode: 'start' },
      environment: { kind: 'wsl', distro: 'Ubuntu' },
      cwd: '/home/user/my app',
      wsl: { agent: TOOLS.agent },
    });
  });

  it('lets the project choose its side, or go back to automatic', async () => {
    const ctx = await wslProject();
    expect(await ok(ctx, 'project', 'set', 'MYAPP', '--agent-side', 'wsl')).toEqual([
      'MYAPP: agent side wsl.',
    ]);
    expect(await ok(ctx, 'project', 'show', 'MYAPP')).toContain('  agent side   wsl');
    await ok(ctx, 'project', 'set', 'MYAPP', '--agent-side', 'auto');
    expect((await ok(ctx, 'project', 'show', 'MYAPP')).join('\n')).toContain('agent side   auto');
    expect(await run(['project', 'set', 'MYAPP', '--agent-side', 'mac'], ctx)).toBe(2);
  });

  it('refuses an agent side for a Windows project', async () => {
    const ctx = await withTicket();
    expect(await refused(ctx, 'project', 'set', 'API', '--agent-side', 'wsl')).toBe(
      'API is not a WSL project: its agent CLI runs on Windows.',
    );
  });
});

describe('an agent CLI that stops with an error', () => {
  it('is reported, and the instance stays to be resumed', async () => {
    const ctx = await withTicket({ launchExit: 1 });
    const lines = (await ok(ctx, 'start', '--ticket', 'API-1')).filter(notWarning);
    const [instance] = await instances(ctx);
    expect(lines.slice(1)).toEqual([
      `The agent CLI stopped with exit code 1. Resume the session with: dranops resume ${instance?.id ?? ''}`,
    ]);
  });
});

describe('start: the ticket branch', () => {
  const clean: GitState = {
    current: 'main',
    tracked: 0,
    untracked: 0,
    baseBranch: 'main',
    hasRemote: true,
    branches: [{ name: 'main', local: true, remote: true, behind: 0 }],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  // The fake git is asked about the repository root, which is the project path here.
  const setup = (state: GitState, extra: TestSetup = {}) =>
    withTicket({
      gitStates: { 'host /work/api': state },
      ...extra,
    });

  it('creates feat/<CODE>_<name> from the base branch before launching', async () => {
    const ctx = await setup(clean);
    const lines = await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.gitCalls).toEqual(['host /work/api: create feat/API-1_rate-limit from main']);
    expect(lines).toContain('On branch feat/API-1_rate-limit (created from main).');
    expect(ctx.launches).toHaveLength(1);
  });

  it('joins the branch the ticket already has, including one only on origin', async () => {
    const ctx = await setup({
      ...clean,
      branches: [...clean.branches, { name: 'fix/API-1_old', local: false, remote: true }],
    });
    const lines = await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.gitCalls).toEqual(['host /work/api: join fix/API-1_old (from origin)']);
    expect(lines).toContain('On branch fix/API-1_old (from origin).');
  });

  it('stays quiet and does nothing when already on the ticket branch', async () => {
    const ctx = await setup({
      ...clean,
      current: 'feat/API-1_x',
      tracked: 3,
      branches: [...clean.branches, { name: 'feat/API-1_x', local: true, remote: false }],
    });
    await ok(ctx, 'start', '--ticket', 'API-1');
    expect(ctx.gitCalls).toEqual([]);
    expect(ctx.launches).toHaveLength(1);
  });

  it('refuses a dirty tree, launches nothing and leaves no instance', async () => {
    const ctx = await setup({ ...clean, tracked: 2 });
    expect(await refused(ctx, 'start', '--ticket', 'API-1')).toMatch(
      /2 uncommitted changes.*--no-branch/s,
    );
    expect(ctx.gitCalls).toEqual([]);
    expect(ctx.launches).toEqual([]);
    expect(await instances(ctx)).toEqual([]);
  });

  it('--no-branch starts on the current branch whatever the state', async () => {
    const ctx = await setup({ ...clean, tracked: 2 });
    await ok(ctx, 'start', '--ticket', 'API-1', '--no-branch');
    expect(ctx.gitCalls).toEqual([]);
    expect(ctx.launches).toHaveLength(1);
  });

  it('--branch picks the branch, and creates it when it does not exist', async () => {
    const ctx = await setup(clean);
    await ok(ctx, 'start', '--ticket', 'API-1', '--branch', 'spike/rate');
    expect(ctx.gitCalls).toEqual(['host /work/api: create spike/rate from main']);
  });

  it('refuses --branch together with --no-branch, and an invalid name', async () => {
    const ctx = await setup(clean);
    expect(
      await refused(ctx, 'start', '--ticket', 'API-1', '--branch', 'a', '--no-branch'),
    ).toMatch(/either/);
    expect(await refused(ctx, 'start', '--ticket', 'API-1', '--branch', 'a b')).toMatch(
      /not a valid branch name/,
    );
  });

  it('prints the warnings and still starts', async () => {
    const ctx = await setup({
      current: 'main',
      tracked: 0,
      untracked: 2,
      baseBranch: 'main',
      hasRemote: true,
      branches: clean.branches,
    });
    const lines = await ok(ctx, 'start', '--ticket', 'API-1');
    expect(lines).toContain('Warning: 2 untracked files stay where they are.');
    expect(lines.some((l) => l.startsWith('Warning: The remote was never fetched'))).toBe(true);
    expect(ctx.launches).toHaveLength(1);
  });

  it('does not touch git when there is no ticket and no --branch', async () => {
    const ctx = await setup(clean);
    await ok(ctx, 'start', '--project', 'API');
    expect(ctx.gitCalls).toEqual([]);
  });

  it('says so, and carries on, when git cannot read the repository', async () => {
    const ctx = await withTicket();
    const lines = await ok(ctx, 'start', '--ticket', 'API-1');
    expect(lines).toContain(
      'Warning: git could not read /work/api: staying on the current branch.',
    );
    expect(ctx.launches).toHaveLength(1);
  });

  it("reports git's refusal and launches nothing", async () => {
    const ctx = await setup(clean, {
      gitFailures: { 'host /work/api': 'Could not switch to x: error: boom' },
    });
    expect(await refused(ctx, 'start', '--ticket', 'API-1')).toBe(
      'Could not switch to x: error: boom',
    );
    expect(ctx.launches).toEqual([]);
    expect(await instances(ctx)).toEqual([]);
  });

  it('uses the repository of a WSL project, inside its distribution', async () => {
    const ctx = testContext({
      folders: [String.raw`\\wsl.localhost\Ubuntu\home\user\app`],
      repos: { 'wsl:Ubuntu /home/user/app': '/home/user/app' },
      distros: ['Ubuntu'],
      wslAgents: { Ubuntu: { agent: '/usr/bin/claude', node: '/usr/bin/node', nodeMajor: 22 } },
      gitStates: { 'wsl:Ubuntu /home/user/app': clean },
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/app', '--key', 'APP');
    await ok(ctx, 'ticket', 'add', '--project', 'APP', '--title', 'Add a cache');
    await ok(ctx, 'start', '--ticket', 'APP-1');
    expect(ctx.gitCalls).toEqual([
      'wsl:Ubuntu /home/user/app: create feat/APP-1_add-a-cache from main',
    ]);
  });
});

describe('fetch', () => {
  it('fetches origin of the project, on request only', async () => {
    const ctx = await withTicket();
    const lines = await ok(ctx, 'fetch', 'API');
    expect(ctx.gitCalls).toEqual(['host /work/api: fetch']);
    expect(lines).toEqual(['Fetched origin for API.']);
  });

  it('reports a failed fetch', async () => {
    const ctx = await withTicket({
      gitFailures: { 'host /work/api': 'Could not fetch: fatal: no network' },
    });
    expect(await refused(ctx, 'fetch', 'API')).toBe('Could not fetch: fatal: no network');
  });

  it('needs a known project', async () => {
    const ctx = await withTicket();
    expect(await refused(ctx, 'fetch', 'NOPE')).toMatch(/No project "NOPE"/);
    ctx.errors.length = 0;
    expect(await run(['fetch'], ctx)).toBe(2);
  });
});
