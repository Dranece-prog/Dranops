import { describe, expect, it, vi } from 'vitest';

// Every way to start a process is replaced by a spy that fails the test if used.
const spawned = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('node:child_process', () => {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      spawned.calls.push(`${name} ${JSON.stringify(args)}`);
      throw new Error('the demo must not start a process');
    };
  return {
    spawn: record('spawn'),
    exec: record('exec'),
    execFile: record('execFile'),
    fork: record('fork'),
    spawnSync: record('spawnSync'),
    execSync: record('execSync'),
    execFileSync: record('execFileSync'),
  };
});

const { demoCommandOutput, demoSource, DEMO_CYCLE_MS } = await import('./demo-source.js');
const { captureLine, readCapture } = await import('@dranops/core');

describe('demo commands', () => {
  it('give a fabricated log between the marks of a captured command, and run nothing', () => {
    const output = demoCommandOutput(captureLine('tail -n 3 /var/log/orders/worker.log', 'abc1'));
    const lines = (output ?? '').split('\r\n');
    expect(readCapture(lines, 'abc1')).toMatchObject({ state: 'done', exitCode: 0 });
    expect(output).toContain('DB_PASSWORD=');
    expect(
      readCapture(
        (demoCommandOutput(captureLine('systemctl restart orders-worker', 'abc2')) ?? '').split(
          '\r\n',
        ),
        'abc2',
      ),
    ).toEqual({
      state: 'done',
      output: 'Demo mode: nothing runs here.',
      exitCode: 1,
    });
    expect(demoCommandOutput('ls -la')).toBeUndefined();
    expect(spawned.calls).toEqual([]);
  });

  it('wait on the support session, one command that reads and one that changes something', async () => {
    const cards = (await demoSource().cards()).filter((c) => c.instanceId === 'demo-0009');
    expect(cards.map((c) => [c.kind, c.proposal.server, c.proposal.class])).toEqual([
      ['command', 'app-1', 'read'],
      ['command', 'app-1', 'write'],
    ]);
  });
});

describe('demo source', () => {
  it('follows its script: a permission at 8 s, a question at 25 s, an answer at 30 s', async () => {
    let now = Date.UTC(2026, 0, 1);
    const source = demoSource(() => now);
    const statusOf = async (key: string) =>
      (await source.collect()).instances.find((i) => i.key === key)?.status;
    expect(await statusOf('demo-0001')).toBe('working');
    now += 9000;
    expect(await statusOf('demo-0001')).toBe('needs-you:permission');
    now += 17_000;
    expect(await statusOf('demo-0002')).toBe('needs-you:question');
    now += 5000;
    expect(await statusOf('demo-0001')).toBe('unread');
    now += DEMO_CYCLE_MS;
    expect(await statusOf('demo-0001')).toBe('unread');
  });

  it('lists what needs the user first, and reads an answer once seen', async () => {
    let now = Date.UTC(2026, 0, 1);
    const source = demoSource(() => now);
    now += 31_000;
    const snapshot = await source.collect();
    const statuses = snapshot.instances.map((i) => i.status);
    expect(statuses.indexOf('unread')).toBeLessThan(statuses.indexOf('working'));
    now += 1000;
    await source.markSeen(['demo-session-0001']);
    now += 1000;
    const after = await source.collect();
    expect(after.instances.find((i) => i.key === 'demo-0001')?.status).not.toBe('unread');
  });

  it('starts no process, even when asked to open a terminal', async () => {
    let now = Date.UTC(2026, 0, 1);
    const source = demoSource(() => now);
    for (let step = 0; step < 70; step += 1) {
      now += 1000;
      await source.collect();
    }
    const [first] = (await source.collect()).instances;
    expect(first && (await source.openTerminal(first))).toEqual({
      ok: false,
      error: { key: 'error.demo' },
    });
    expect(spawned.calls).toEqual([]);
  });
});

describe('demo tickets', () => {
  it('has GitHub tickets with a sync line, remembers filters, and syncs without a process', async () => {
    let now = Date.UTC(2026, 0, 1);
    const source = demoSource(() => now);
    const first = await source.collect();
    expect(first.tickets.filter((t) => t.source === 'github').length).toBeGreaterThan(0);
    expect(first.ticketSyncs).toEqual([
      expect.objectContaining({
        projectKey: 'WEB',
        syncedAt: new Date(now - 3 * 3600_000).toISOString(),
      }),
    ]);
    await source.setTicketFilter('WEB', 'label:bug');
    now += 1000;
    await source.syncTickets('WEB');
    expect(await source.fetchOrigin('WEB')).toEqual({ ok: true });
    const after = await source.collect();
    expect(after.ticketFilters).toEqual({ WEB: 'label:bug' });
    expect(after.ticketSyncs[0]?.syncedAt).toBe(new Date(now).toISOString());
    const detail = await source.ticketDetail('SHOP-41');
    expect(detail.ok && detail.detail.pullRequests.length).toBe(1);
    expect(spawned.calls).toEqual([]);
  });

  it('keeps the agents created and changed in the demo, in memory', async () => {
    const source = demoSource(() => 0);
    const before = await source.listAgents();
    if (!before.ok) throw new Error('no agents');
    expect(before.view.proposals.map((p) => p.name)).toContain('documenter');
    expect(await source.createAgent({ name: 'documenter', proposed: true })).toEqual({ ok: true });
    expect(await source.editAgent({ name: 'documenter', model: 'haiku' })).toEqual({ ok: true });
    const after = await source.listAgents();
    if (!after.ok) throw new Error('no agents');
    expect(after.view.proposals.map((p) => p.name)).not.toContain('documenter');
    expect(after.view.places[0]?.agents.find((a) => a.name === 'documenter')?.model).toBe('haiku');
    expect(await source.createAgent({ name: 'documenter', proposed: true })).toEqual({
      ok: false,
      error: { key: 'agents.exists', params: { name: 'documenter' } },
    });
  });
});
