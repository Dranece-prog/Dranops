import { HOST, instancesSpec, wsl, type Instance } from '@dranops/core';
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
  expect(await run(argv, ctx)).not.toBe(0);
  return ctx.errors.join(' / ');
}

async function supports(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value.filter((i) => i.role === 'support');
}

const REQUEST = [
  '--channel',
  'email',
  '--summary',
  'Orders stay pending',
  '--ticket',
  'HD-42',
  '--target',
  'production',
  '--server',
  'app-1',
  '--server',
  'deploy@db.example.com',
];

describe('support start', () => {
  it('records the request on a support instance in a folder of its own', async () => {
    const ctx = testContext({ folders: ['/work'] });
    const lines = await ok(ctx, 'support', 'start', ...REQUEST);
    const [s] = await supports(ctx);
    const folder = `/data/free/${(s?.id ?? '').slice(0, 8)}`;
    expect(s).toMatchObject({
      role: 'support',
      projectIds: [],
      environment: HOST,
      cwd: folder,
      state: 'active',
      support: {
        channel: 'email',
        summary: 'Orders stay pending',
        ticket: 'HD-42',
        target: 'production',
        servers: ['app-1', 'deploy@db.example.com'],
        sshSide: HOST,
      },
    });
    expect(lines).toContain(
      `Support ${(s?.id ?? '').slice(0, 8)} starting in ${folder}, for "Orders stay pending" on production: it proposes commands, and never runs one.`,
    );
  });

  it('runs as the support agent, reading only, and starts by telling it the request', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'support', 'start', ...REQUEST, '--model', 'opus');
    const launch = ctx.launches.at(-1);
    expect(launch?.request).toMatchObject({
      mode: 'start',
      role: 'support',
      agent: 'support',
      model: 'opus',
    });
    expect(launch?.request.agents?.support?.prompt).toContain('propose_remote_command');
    expect(launch?.request.prompt).toContain(
      'Support request received by email (ticket HD-42), about the production environment: Orders stay pending',
    );
    expect(launch?.request.prompt).toContain('SSH terminals open: app-1, deploy@db.example.com.');
  });

  it('runs the SSH terminals in a distribution when asked', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(ctx, 'support', 'start', ...REQUEST, '--ssh-side', 'wsl:Ubuntu');
    const [s] = await supports(ctx);
    expect(s?.support?.sshSide).toEqual(wsl('Ubuntu'));
  });

  it('takes a request without a server or a ticket', async () => {
    const ctx = testContext({ folders: ['/work'] });
    await ok(
      ctx,
      'support',
      'start',
      '--channel',
      'phone',
      '--summary',
      'Slow',
      '--target',
      'test',
    );
    const [s] = await supports(ctx);
    expect(s?.support).toEqual({
      channel: 'phone',
      summary: 'Slow',
      target: 'test',
      servers: [],
      sshSide: HOST,
    });
  });

  it('names what is wrong, and starts nothing', async () => {
    const ctx = testContext({ folders: ['/work'] });
    expect(
      await refused(
        ctx,
        'support',
        'start',
        '--channel',
        'fax',
        '--summary',
        'Slow',
        '--target',
        'test',
        '--server=-oProxyCommand=x',
      ),
    ).toBe(
      'The channel is one of chat, ticket, phone, email. "-oProxyCommand=x" is not a server ssh takes: a host name or alias, maybe with a user, such as deploy@app-1.',
    );
    expect(await refused(ctx, 'support', 'start', '--channel', 'chat', '--target', 'x')).toBe(
      'Say what the request is about with --summary.',
    );
    expect(await supports(ctx)).toEqual([]);
    expect(ctx.launches).toEqual([]);
  });
});

describe('the support template', () => {
  const TEMPLATE = '/home/user/support-kb';
  const repos = { [`wsl:Ubuntu ${TEMPLATE}`]: TEMPLATE, 'host /work/kb': '/work/kb' };
  const TEMPLATE_SEEN = String.raw`\\wsl.localhost\Ubuntu\home\user\support-kb`;

  it('is set, shown and cleared with config, and must be the root of a repository', async () => {
    const ctx = testContext({
      folders: ['/work', '/work/kb', '/work/kb/docs', TEMPLATE_SEEN],
      repos,
      distros: ['Ubuntu'],
    });
    // A stopped distribution is not started to look at the folder.
    ctx.setDistros([]);
    expect(
      await refused(ctx, 'config', 'support-template', TEMPLATE, '--environment', 'wsl:Ubuntu'),
    ).toBe('The WSL distribution "Ubuntu" is not running. Start it (wsl -d Ubuntu) and try again.');
    ctx.setDistros(['Ubuntu']);
    expect(
      await ok(
        ctx,
        'config',
        'support-template',
        TEMPLATE,
        '--environment',
        'wsl:Ubuntu',
        '--prepare',
        './prepare.sh',
      ),
    ).toEqual([`support-template  ${TEMPLATE} (wsl:Ubuntu), prepared by ./prepare.sh`]);
    expect(await ok(ctx, 'config')).toEqual([
      'language  en',
      `support-template  ${TEMPLATE} (wsl:Ubuntu), prepared by ./prepare.sh`,
    ]);
    expect(await refused(ctx, 'config', 'support-template', '/work/kb/docs')).toBe(
      'Not the root of a git repository: /work/kb/docs. Support sessions are cloned from it with git.',
    );
    expect(await ok(ctx, 'config', 'support-template', '/work/kb')).toEqual([
      'support-template  /work/kb (host)',
    ]);
    expect(await ok(ctx, 'config', 'support-template', '--clear')).toEqual([
      'support-template  none: support sessions start in an empty folder',
    ]);
  });

  it('is cloned for each session, prepared in its terminal, and the session runs in the clone', async () => {
    const ctx = testContext({
      folders: ['/work', TEMPLATE_SEEN],
      repos,
      distros: ['Ubuntu'],
      wslAgents: {
        Ubuntu: { agent: '/home/user/bin/claude', node: '/usr/bin/node', nodeMajor: 22 },
      },
    });
    await ok(
      ctx,
      'config',
      'support-template',
      TEMPLATE,
      '--environment',
      'wsl:Ubuntu',
      '--prepare',
      './prepare.sh',
    );
    const lines = await ok(ctx, 'support', 'start', ...REQUEST);
    const [s] = await supports(ctx);
    const clone = `/home/user/.dranops/worktrees/support/${(s?.id ?? '').slice(0, 8)}`;
    expect(ctx.gitCalls).toEqual([`wsl:Ubuntu ${TEMPLATE}: clone ${clone}`]);
    expect(ctx.prepared).toEqual([`wsl:Ubuntu ${clone}: ./prepare.sh`]);
    expect(s).toMatchObject({ environment: wsl('Ubuntu'), cwd: clone, supportClone: clone });
    expect(ctx.launches.at(-1)).toMatchObject({ cwd: clone, environment: wsl('Ubuntu') });
    expect(lines.slice(0, 2)).toEqual([
      `Cloning the support template ${TEMPLATE} into ${clone}.`,
      'Preparing the clone: ./prepare.sh',
    ]);
    // A second session at the same time gets a clone of its own.
    await ok(ctx, 'support', 'start', ...REQUEST);
    const clones = (await supports(ctx)).map((i) => i.supportClone);
    expect(new Set(clones).size).toBe(2);
  });

  it('starts no agent when the preparation fails, and removes the clone', async () => {
    const ctx = testContext({ folders: ['/work', '/work/kb'], repos, prepareExit: 3 });
    await ok(ctx, 'config', 'support-template', '/work/kb', '--prepare', 'npm ci');
    const why = await refused(ctx, 'support', 'start', ...REQUEST);
    expect(why).toBe(
      'The preparation command ended with code 3: the agent does not start, and the clone is removed.',
    );
    expect(ctx.gitCalls.at(-1)).toBe('host: remove clone /data/worktrees/support/id-1');
    expect(ctx.launches).toEqual([]);
    expect(await supports(ctx)).toEqual([]);
  });

  it('goes with the instance: kept while it holds work unless forced, made again on resume', async () => {
    const ctx = testContext({ folders: ['/work', '/work/kb'], repos });
    await ok(ctx, 'config', 'support-template', '/work/kb');
    await ok(ctx, 'support', 'start', ...REQUEST);
    const clone = '/data/worktrees/support/id-1';
    ctx.unpushed.set(clone, ['a1b2c3d Note the fix']);
    expect(await refused(ctx, 'archive', 'id-1')).toContain(
      'a1b2c3d Note the fix (commit pushed nowhere)',
    );
    ctx.unpushed.delete(clone);
    ctx.worktreeChanges.set(clone, ['?? notes.md']);
    expect(await refused(ctx, 'archive', 'id-1')).toContain(
      `The support clone ${clone} holds work that would be lost:`,
    );
    await ok(ctx, 'archive', 'id-1', '--force');
    expect(ctx.gitCalls.at(-1)).toBe(`host: remove clone ${clone}`);
    ctx.gitCalls.length = 0;
    await ok(ctx, 'resume', 'id-1');
    expect(ctx.gitCalls).toEqual([`host /work/kb: clone ${clone}`]);
    expect(ctx.launches.at(-1)).toMatchObject({ cwd: clone });
    ctx.worktreeChanges.delete(clone);
    await ok(ctx, 'archive', 'id-1');
    await ok(ctx, 'forget', 'id-1');
    expect(await supports(ctx)).toEqual([]);
  });

  it('is not made again from a template that moved to another distribution', async () => {
    const other = String.raw`\\wsl.localhost\Debian\home\user\support-kb`;
    const ctx = testContext({
      folders: ['/work', TEMPLATE_SEEN, other],
      repos: { ...repos, [`wsl:Debian ${TEMPLATE}`]: TEMPLATE },
      distros: ['Ubuntu', 'Debian'],
      wslAgents: {
        Ubuntu: { agent: '/home/user/bin/claude', node: '/usr/bin/node', nodeMajor: 22 },
      },
    });
    await ok(ctx, 'config', 'support-template', TEMPLATE, '--environment', 'wsl:Ubuntu');
    await ok(ctx, 'support', 'start', ...REQUEST);
    const [s] = await supports(ctx);
    await ok(ctx, 'archive', s?.id ?? '');
    await ok(ctx, 'config', 'support-template', TEMPLATE, '--environment', 'wsl:Debian');
    ctx.gitCalls.length = 0;
    expect(await refused(ctx, 'resume', s?.id ?? '')).toBe(
      `The support clone ${s?.supportClone ?? ''} is gone, and the support template is now on another side (wsl:Debian): it cannot be made again in wsl:Ubuntu.`,
    );
    expect(ctx.gitCalls).toEqual([]);
  });

  it('cannot be made again once the template setting is gone', async () => {
    const ctx = testContext({ folders: ['/work', '/work/kb'], repos });
    await ok(ctx, 'config', 'support-template', '/work/kb');
    await ok(ctx, 'support', 'start', ...REQUEST);
    await ok(ctx, 'archive', 'id-1');
    await ok(ctx, 'config', 'support-template', '--clear');
    expect(await refused(ctx, 'resume', 'id-1')).toBe(
      'The support clone /data/worktrees/support/id-1 is gone and no support template is set to clone it again: set one with dranops config support-template.',
    );
  });
});
