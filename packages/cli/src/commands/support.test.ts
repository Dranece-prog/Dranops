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
