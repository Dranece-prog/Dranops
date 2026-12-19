import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { SetupCheck } from '@dranops/core';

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
  return ctx.errors.join('\n');
}

/** The tools' lines: what comes before the GitHub section. */
const tools = (lines: readonly string[]): string[] => lines.slice(0, lines.indexOf('GitHub'));

const HOST_AGENT = { path: '/bin/claude', version: '2.1.345' };
const base: TestSetup = {
  folders: ['/work', '/work/api'],
  agents: { host: HOST_AGENT },
  gitVersions: { host: '2.49.0' },
};

describe('doctor on this machine', () => {
  it('lists what is found, and says the hooks were never verified', async () => {
    const ctx = testContext(base);
    expect(await ok(ctx, 'doctor')).toEqual([
      'host',
      '  agent CLI  ok       2.1.345 (/bin/claude)',
      '  git        ok       2.49.0',
      '  Node.js    ok       22.4.0',
      '  hooks      verify   never verified with this agent CLI: run `dranops doctor --verify`',
      'GitHub',
      '  gh         warn     GitHub CLI not found: only needed for tickets from GitHub (https://cli.github.com)',
      'roles',
      "  orchestrator  ok       Dranops' own definition",
      "  master     ok       Dranops' own definition",
      "  project-manager  ok       Dranops' own definition",
      "  support    ok       Dranops' own definition",
      'tickets',
      '  local      ok       local tickets only',
    ]);
  });

  it('says what is missing and how to fix it', async () => {
    const ctx = testContext({ folders: [], nodeVersion: '16.20.0' });
    expect((await ok(ctx, 'doctor')).slice(0, 5)).toEqual([
      'host',
      '  agent CLI  missing  not found on the PATH (install it, or set DRANOPS_AGENT_PATH)',
      '  git        missing  not found on the PATH',
      '  Node.js    old      16.20.0: the hooks need 18 or later',
      '  hooks      -        needs the agent CLI',
    ]);
  });

  it('reports an agent CLI whose version could not be read', async () => {
    const ctx = testContext({ ...base, agents: { host: { path: '/bin/claude' } } });
    expect((await ok(ctx, 'doctor'))[1]).toBe(
      '  agent CLI  ok       version unknown (/bin/claude)',
    );
  });
});

describe('doctor in WSL distributions', () => {
  const wsl: TestSetup = {
    ...base,
    distros: ['Ubuntu'],
    agents: { ...base.agents, 'wsl:Ubuntu': { path: '/home/u/bin/claude', version: '2.1.337' } },
    gitVersions: { ...base.gitVersions, 'wsl:Ubuntu': '2.34.1' },
    wslAgents: { Ubuntu: { agent: '/home/u/bin/claude', node: '/home/u/bin/node', nodeMajor: 22 } },
    repos: { 'wsl:Ubuntu /home/u/app': '/home/u/app' },
  };

  async function withWslProject(extra: TestSetup = {}): Promise<TestContext> {
    const ctx = testContext({
      ...wsl,
      ...extra,
      folders: [...(wsl.folders ?? []), String.raw`\\wsl.localhost\Ubuntu\home\u\app`],
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/u/app', '--key', 'APP');
    return ctx;
  }

  it('checks every running distribution that holds a project', async () => {
    const ctx = await withWslProject();
    expect(tools(await ok(ctx, 'doctor'))).toEqual([
      'host',
      '  agent CLI  ok       2.1.345 (/bin/claude)',
      '  git        ok       2.49.0',
      '  Node.js    ok       22.4.0',
      '  hooks      verify   never verified with this agent CLI: run `dranops doctor --verify`',
      'wsl:Ubuntu',
      '  agent CLI  ok       2.1.337 (/home/u/bin/claude)',
      '  git        ok       2.34.1',
      '  Node.js    ok       22 (/home/u/bin/node)',
      '  hooks      verify   never verified with this agent CLI: run `dranops doctor --verify`',
    ]);
  });

  it('says what the distribution lacks', async () => {
    const ctx = await withWslProject({
      agents: { host: HOST_AGENT },
      gitVersions: {},
      wslAgents: { Ubuntu: { node: '/usr/bin/node', nodeMajor: 12 } },
    });
    expect(tools(await ok(ctx, 'doctor')).slice(5)).toEqual([
      'wsl:Ubuntu',
      '  agent CLI  missing  not found in Ubuntu (looked on the PATH of an interactive bash and where its installers put it)',
      '  git        missing  not found in Ubuntu',
      '  Node.js    old      12 (/usr/bin/node): the hooks need 18 or later',
      '  hooks      -        needs the agent CLI',
    ]);
  });

  it('does not start a stopped distribution', async () => {
    const ctx = await withWslProject();
    ctx.setDistros([]);
    expect(tools(await ok(ctx, 'doctor')).slice(5)).toEqual([
      'wsl:Ubuntu',
      '  not running: not checked (start it, then run doctor again)',
    ]);
  });

  it('leaves out distributions that hold no project', async () => {
    const ctx = testContext({ ...wsl });
    expect(tools(await ok(ctx, 'doctor'))).toHaveLength(5);
  });
});

describe('doctor --verify', () => {
  it('runs one short session with the hooks, records the version, and cleans up', async () => {
    const ctx = testContext(base);
    const lines = await ok(ctx, 'doctor', '--verify');
    expect(lines).toContain(
      'Verifying the hooks on host with agent CLI 2.1.345: one short non-interactive session (one model call).',
    );
    expect(lines).toContain('Hooks verified on host with agent CLI 2.1.345.');
    expect(ctx.launches).toHaveLength(1);
    expect(ctx.launches[0]).toMatchObject({
      request: { mode: 'start', nonInteractive: true, cheapestModel: true },
      cwd: '/tmp/scratch-1',
      environment: { kind: 'host' },
    });
    expect(ctx.launches[0]?.request.prompt).toMatch(/ok/);
    expect(ctx.scratchRemoved()).toEqual(['/tmp/scratch-1']);
    expect((await ok(ctx, 'doctor')).at(4)).toBe(
      '  hooks      ok       verified with 2.1.345 on 2026-01-01',
    );
  });

  it('says what was missing, records nothing and exits with an error', async () => {
    const ctx = testContext({ ...base, verifyEvents: ['SessionStart', 'UserPromptSubmit'] });
    expect(await refused(ctx, 'doctor', '--verify')).toBe(
      [
        'The hooks could not be verified on host with agent CLI 2.1.345:',
        '  no Stop event arrived',
        '  no SessionEnd event arrived',
      ].join('\n'),
    );
    expect(ctx.scratchRemoved()).toEqual(['/tmp/scratch-1']);
    expect((await ok(ctx, 'doctor')).at(4)).toMatch(/^ {2}hooks {6}verify {3}never verified/);
  });

  it('reports a session that could not start', async () => {
    const ctx = testContext({ ...base, launchError: 'Could not start the agent CLI: boom' });
    expect(await refused(ctx, 'doctor', '--verify')).toBe('Could not start the agent CLI: boom');
    expect(ctx.scratchRemoved()).toEqual(['/tmp/scratch-1']);
  });

  it('cannot verify what is not there', async () => {
    const ctx = testContext({ folders: [] });
    expect(await refused(ctx, 'doctor', '--verify')).toBe(
      'Cannot verify the hooks on host: the agent CLI was not found.',
    );
    expect(ctx.launches).toEqual([]);
  });

  it('refuses a Node.js too old for the hooks, before any model call', async () => {
    const ctx = testContext({ ...base, nodeVersion: '16.20.0' });
    expect(await refused(ctx, 'doctor', '--verify')).toBe(
      'Cannot verify the hooks on host: Node.js 18 or later is needed (this one is 16.20.0).',
    );
    expect(ctx.launches).toEqual([]);
  });

  it('verifies each distribution holding a project, with its own tools', async () => {
    const ctx = testContext({
      ...base,
      distros: ['Ubuntu'],
      agents: { ...base.agents, 'wsl:Ubuntu': { path: '/home/u/bin/claude', version: '2.1.337' } },
      wslAgents: {
        Ubuntu: { agent: '/home/u/bin/claude', node: '/home/u/bin/node', nodeMajor: 22 },
      },
      repos: { 'wsl:Ubuntu /home/u/app': '/home/u/app' },
      folders: [...(base.folders ?? []), String.raw`\\wsl.localhost\Ubuntu\home\u\app`],
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/u/app', '--key', 'APP');
    const lines = await ok(ctx, 'doctor', '--verify');
    expect(ctx.launches.map((l) => l.environment)).toEqual([
      { kind: 'host' },
      { kind: 'wsl', distro: 'Ubuntu' },
    ]);
    expect(ctx.launches[1]).toMatchObject({
      cwd: '/tmp/scratch-2',
      wsl: { agent: '/home/u/bin/claude', node: '/home/u/bin/node' },
    });
    expect(lines).toContain('Hooks verified on wsl:Ubuntu with agent CLI 2.1.337.');
  });
});

describe('after an agent CLI update', () => {
  it('doctor asks for the verification again', async () => {
    const ctx = testContext(base);
    await ok(ctx, 'doctor', '--verify');
    ctx.setAgentVersion('host', '2.1.346');
    expect((await ok(ctx, 'doctor')).at(4)).toBe(
      '  hooks      verify   the agent CLI is 2.1.346, hooks were verified with 2.1.345: run `dranops doctor --verify`',
    );
  });

  it('start prints one line, then goes on', async () => {
    const ctx = testContext(base);
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'doctor', '--verify');
    ctx.setAgentVersion('host', '2.1.346');
    const lines = await ok(ctx, 'start', '--project', 'API');
    expect(lines.filter((l) => l.startsWith('Note: the agent CLI is'))).toEqual([
      "Note: the agent CLI is 2.1.346 but Dranops' hooks were verified with 2.1.345: run `dranops doctor --verify`.",
    ]);
    expect(ctx.launches).toHaveLength(2);
  });

  it('start says nothing when the version is the verified one, or none was verified', async () => {
    const ctx = testContext({
      ...base,
      gitStates: {
        'host /work/api': {
          tracked: 0,
          untracked: 0,
          hasRemote: false,
          branches: [{ name: 'main', local: true, remote: false }],
          baseBranch: 'main',
          current: 'main',
        },
      },
    });
    await ok(ctx, 'project', 'add', '/work/api');
    expect((await ok(ctx, 'start', '--project', 'API')).some((l) => l.startsWith('Note:'))).toBe(
      false,
    );
    await ok(ctx, 'doctor', '--verify');
    expect((await ok(ctx, 'start', '--project', 'API')).some((l) => l.startsWith('Note:'))).toBe(
      false,
    );
  });
});

describe('doctor beyond the tools', () => {
  const REPO = 'example-owner/web-shop';
  const linked: TestSetup = {
    ...base,
    folders: [...(base.folders ?? []), '/work/web-shop'],
    repos: { 'host /work/web-shop': '/work/web-shop', 'host /work/api': '/work/api' },
    remotes: { 'host /work/web-shop': `git@github.com:${REPO}.git` },
  };

  async function withProjects(extra: TestSetup = {}): Promise<TestContext> {
    const ctx = testContext({ ...linked, ...extra });
    await ok(ctx, 'project', 'add', '/work/web-shop', '--key', 'WEB');
    await ok(ctx, 'project', 'set', 'WEB', '--github', 'origin');
    await ok(ctx, 'project', 'add', '/work/api', '--key', 'API');
    return ctx;
  }

  const checksOf = async (ctx: TestContext): Promise<SetupCheck[]> => {
    const [line] = await ok(ctx, 'doctor', '--json');
    return (JSON.parse(line ?? '{}') as { checks: SetupCheck[] }).checks;
  };

  it('flags a missing gh when a project reads GitHub, and says how to fix it', async () => {
    const ctx = await withProjects();
    const lines = await ok(ctx, 'doctor');
    expect(lines).toContain(
      '  gh         missing  GitHub CLI not found: a project reads its tickets from GitHub. Install it from https://cli.github.com, then run `gh auth login`',
    );
    expect(lines).toContain(
      `  WEB        missing  GitHub issues of ${REPO}: needs the GitHub CLI, signed in`,
    );
    expect(lines.slice(lines.indexOf('projects'), lines.indexOf('roles'))).toEqual([
      'projects',
      '  WEB        ok       /work/web-shop',
      '  API        ok       /work/api',
    ]);
  });

  it('asks gh, without the network, whether it is signed in', async () => {
    const ctx = await withProjects({
      gh: {
        '--version': 'gh version 2.60.0 (2026-11-01)',
        'config get -h github.com user': 'user',
      },
    });
    const checks = await checksOf(ctx);
    expect(checks.find((c) => c.subject === 'gh')).toMatchObject({
      state: 'ok',
      code: 'gh.ok',
      params: { version: '2.60.0' },
    });
    expect(checks.find((c) => c.area === 'tickets' && c.subject === 'WEB')?.state).toBe('ok');
    expect(ctx.ghCalls).toEqual(['host: --version', 'host: config get -h github.com user']);

    const out = await withProjects({ gh: { '--version': 'gh version 2.60.0 (2026-11-01)' } });
    expect((await checksOf(out)).find((c) => c.subject === 'gh')?.code).toBe('gh.signed-out');
  });

  it('checks the server of a Linear or Asana project in its folder, without a model call', async () => {
    const list = 'linear: https://mcp.linear.app/mcp (HTTP) - ! Needs authentication';
    const ctx = await withProjects({ trackerServers: list });
    await ok(ctx, 'project', 'set', 'API', '--linear', 'SHOP');
    const lines = await ok(ctx, 'doctor');
    expect(lines).toContain(
      `  API        missing  Linear team SHOP: its server is not signed in. Run claude in ${ctx.trackerFolder}, then /mcp`,
    );
    expect(ctx.trackerCalls).toEqual([]);

    const broken = await withProjects({ trackerServers: new Error('claude not found') });
    await ok(broken, 'project', 'set', 'API', '--asana', 'Web shop', '--ticket-key', 'TASK');
    const check = (await checksOf(broken)).find((c) => c.code.startsWith('tickets.tracker'));
    expect(check).toMatchObject({ subject: 'API', state: 'warn', code: 'tickets.tracker-unknown' });
  });

  it('flags a project folder that is gone or no longer a repository', async () => {
    const ctx = await withProjects({ repos: { 'host /work/web-shop': '/work/web-shop' } });
    ctx.forgetFolder('/work/web-shop');
    const checks = await checksOf(ctx);
    expect(checks.filter((c) => c.area === 'projects').map((c) => c.code)).toEqual([
      'project.no-folder',
      'project.not-git',
    ]);
  });

  it("warns about a role whose own definition lists tools: Dranops' tools are lost", async () => {
    const file = path.join(os.homedir(), '.claude', 'agents', 'master.md');
    const ctx = testContext({
      ...base,
      agentFiles: {
        [file]:
          '---\nname: master\ndescription: Leads a feature.\ntools: Read, Grep\n---\n\nLead.\n',
      },
    });
    const master = (await checksOf(ctx)).find((c) => c.subject === 'master');
    expect(master).toMatchObject({ state: 'warn', code: 'role.narrowed', params: { file } });
    expect(await ok(ctx, 'doctor')).toContain(
      `  master     warn     your own definition lists its tools (Read, Grep): the session gets only those, and loses Dranops' tools. Remove the tools line from ${file}`,
    );
  });
});
