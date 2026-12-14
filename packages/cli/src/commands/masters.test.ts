import { HOST, instancesSpec, type Instance } from '@dranops/core';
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

async function instances(ctx: TestContext): Promise<Instance[]> {
  const result = await ctx.store.load(instancesSpec);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const master = async (ctx: TestContext): Promise<Instance> => {
  const found = (await instances(ctx)).find((i) => i.role === 'master');
  if (!found) throw new Error('no master');
  return found;
};

/** SHOP with three tickets; SHOP-1 already has an instance. */
async function setup(): Promise<TestContext> {
  const ctx = testContext({ folders: ['/work', '/work/shop'] });
  await ok(ctx, 'project', 'add', '/work/shop');
  await ok(ctx, 'ticket', 'add', '--project', 'SHOP', '--title', 'Cart total');
  await ok(ctx, 'ticket', 'add', '--project', 'SHOP', '--title', 'Checkout button');
  await ok(ctx, 'ticket', 'add', '--project', 'SHOP', '--title', 'Receipt mail');
  await ok(ctx, 'start', '--ticket', 'SHOP-1', '--no-branch');
  return ctx;
}

describe('master start', () => {
  it("groups a feature's tickets, its children being the instances already on them", async () => {
    const ctx = await setup();
    const [child] = await instances(ctx);
    const lines = await ok(
      ctx,
      'master',
      'start',
      'Faster checkout',
      '--ticket',
      'SHOP-1',
      '--ticket',
      'shop-2',
    );
    const m = await master(ctx);
    const folder = `/data/free/${m.id.slice(0, 8)}`;
    expect(m).toMatchObject({
      role: 'master',
      projectIds: [],
      environment: HOST,
      cwd: folder,
      state: 'active',
      feature: {
        name: 'Faster checkout',
        tickets: [
          { source: 'local', id: 'SHOP-1' },
          { source: 'local', id: 'SHOP-2' },
        ],
        children: [child?.id],
      },
    });
    expect(lines).toContain(
      `Master ${m.id.slice(0, 8)} of "Faster checkout" starting in ${folder}, over SHOP-1 and SHOP-2; 1 child. It reads and proposes, and never changes a file.`,
    );
  });

  it('runs as the master, reading only, and starts by telling it its feature', async () => {
    const ctx = await setup();
    await ok(ctx, 'master', 'start', 'Faster checkout', '--ticket', 'SHOP-1', '--ticket', 'SHOP-2');
    const launch = ctx.launches.at(-1);
    expect(launch?.request).toMatchObject({ mode: 'start', role: 'master', agent: 'master' });
    expect(launch?.request.agents?.master?.prompt).toContain('list_children');
    expect(launch?.request.prompt).toBe(
      'You are the master of the feature "Faster checkout". Its tickets: SHOP-1 (Cart total), SHOP-2 (Checkout button). Start with list_children: tell the user where the feature stands and what needs them, then propose what to start for the tickets that have no child.',
    );
  });

  it('refuses a feature without a name or a ticket, and a ticket it does not know', async () => {
    const ctx = await setup();
    expect(await refused(ctx, 'master', 'start', 'Faster checkout')).toBe(
      'A master groups tickets: give at least one --ticket.',
    );
    expect(await refused(ctx, 'master', 'start', ' ', '--ticket', 'SHOP-1')).toBe(
      'Give the feature a name.',
    );
    expect(await refused(ctx, 'master', 'start', 'X', '--ticket', 'SHOP-9')).toBe(
      'No ticket SHOP-9.',
    );
    expect((await instances(ctx)).filter((i) => i.role === 'master')).toEqual([]);
  });

  it('leaves out of its children an archived instance and another master', async () => {
    const ctx = await setup();
    const [old] = await instances(ctx);
    await ok(ctx, 'archive', (old?.id ?? '').slice(0, 8));
    await ok(ctx, 'start', '--ticket', 'SHOP-1', '--no-branch');
    const fresh = (await instances(ctx)).find((i) => i.state === 'active');
    await ok(ctx, 'master', 'start', 'Checkout', '--ticket', 'SHOP-1');
    await ok(ctx, 'master', 'start', 'Again', '--ticket', 'SHOP-1');
    const masters = (await instances(ctx)).filter((i) => i.role === 'master');
    expect(masters.map((m) => m.feature?.children)).toEqual([[fresh?.id], [fresh?.id]]);
  });
});

describe('master add', () => {
  it('adds tickets to the feature, and the instances working on them', async () => {
    const ctx = await setup();
    await ok(ctx, 'master', 'start', 'Faster checkout', '--ticket', 'SHOP-2');
    const m = await master(ctx);
    expect(m.feature?.children).toEqual([]);
    const [child] = await instances(ctx);
    const lines = await ok(
      ctx,
      'master',
      'add',
      m.id.slice(0, 8),
      '--ticket',
      'SHOP-1',
      '--ticket',
      'SHOP-2',
    );
    expect((await master(ctx)).feature).toEqual({
      name: 'Faster checkout',
      tickets: [
        { source: 'local', id: 'SHOP-2' },
        { source: 'local', id: 'SHOP-1' },
      ],
      children: [child?.id],
    });
    expect(lines).toEqual([`Master ${m.id.slice(0, 8)} now groups SHOP-2 and SHOP-1; 1 child.`]);
  });

  it('refuses an instance that is not a master', async () => {
    const ctx = await setup();
    const [child] = await instances(ctx);
    expect(
      await refused(ctx, 'master', 'add', (child?.id ?? '').slice(0, 8), '--ticket', 'SHOP-2'),
    ).toBe(`Instance ${(child?.id ?? '').slice(0, 8)} (SHOP-1) is not a master.`);
  });
});

describe('start --master', () => {
  it('makes the new instance a child of the master, adding its ticket to the feature', async () => {
    const ctx = await setup();
    await ok(ctx, 'master', 'start', 'Faster checkout', '--ticket', 'SHOP-1');
    const m = await master(ctx);
    await ok(ctx, 'start', '--ticket', 'SHOP-3', '--no-branch', '--master', m.id);
    const child = (await instances(ctx)).find((i) => i.ticket?.id === 'SHOP-3');
    const after = await master(ctx);
    expect(after.feature?.children.at(-1)).toBe(child?.id);
    expect(after.feature?.tickets.map((t) => t.id)).toEqual(['SHOP-1', 'SHOP-3']);
  });

  it('refuses a master it does not know before anything starts', async () => {
    const ctx = await setup();
    const [child] = await instances(ctx);
    expect(
      await refused(ctx, 'start', '--ticket', 'SHOP-2', '--no-branch', '--master', child?.id ?? ''),
    ).toBe(`Instance ${(child?.id ?? '').slice(0, 8)} (SHOP-1) is not a master.`);
    expect(await instances(ctx)).toHaveLength(1);
  });
});
