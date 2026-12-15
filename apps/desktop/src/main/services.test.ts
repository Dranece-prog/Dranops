import { HOST, wsl, type Listener, type SecretStore, type Service } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { TerminalSpec } from './pty-host.js';
import { ServiceRunner, type ServiceRun } from './services.js';
import type { Terminals } from './terminals.js';

const NOW = '2026-01-01T10:00:00.000Z';

class FakeTerminals implements Terminals {
  readonly opened = new Map<string, TerminalSpec>();
  readonly closed: string[] = [];
  refuse = false;
  /** What a terminal prints while it opens, before its opening is answered. */
  onOpen: ((id: string) => void) | undefined;
  open(id: string, spec: TerminalSpec) {
    if (this.refuse) return Promise.resolve({ ok: false as const, error: 'cannot start' });
    this.opened.set(id, spec);
    this.onOpen?.(id);
    return Promise.resolve({ ok: true as const });
  }
  replay() {
    return Promise.resolve(undefined);
  }
  write() {
    // Nothing is typed into a service.
  }
  resize() {
    // Sizes are not this test's subject.
  }
  close(id: string) {
    this.closed.push(id);
    this.opened.delete(id);
  }
  isOpen(id: string) {
    return this.opened.has(id);
  }
  shutdown() {
    this.opened.clear();
  }
}

const service = (id: string, extra: Partial<Service> = {}): Service => ({
  id,
  name: id,
  command: `run ${id}`,
  variables: [],
  start: 'manual',
  health: { kind: 'process' },
  createdAt: NOW,
  ...extra,
});

interface Options {
  listeners?: Listener[];
  /** What each probe of a port answers, in turn; closed once they are used. */
  probes?: Record<number, ('open' | 'closed')[]>;
  checks?: number[];
}

function setup(
  services: Service[],
  stored: Record<string, string> = {},
  broken?: string,
  options: Options = {},
) {
  const terminals = new FakeTerminals();
  let clock = Date.parse(NOW);
  const pending: { run: () => void; ms: number }[] = [];
  const notified: string[] = [];
  const notices: unknown[] = [];
  let listenerCalls = 0;
  const pushed: ServiceRun[][] = [];
  const reads: string[][] = [];
  const secrets: SecretStore = {
    read: (keys) => {
      if (broken !== undefined) return Promise.reject(new Error(broken));
      reads.push([...keys]);
      return Promise.resolve(
        new Map(keys.filter((k) => k in stored).map((k) => [k, stored[k] ?? ''])),
      );
    },
    write: () => Promise.resolve(),
    remove: () => Promise.resolve(),
  };
  const runner = new ServiceRunner({
    terminals,
    services: () => Promise.resolve(services),
    place: (s) =>
      s.projectId === 'p-wsl'
        ? { environment: wsl('Ubuntu-22.04'), cwd: s.cwd ?? '/home/user/web' }
        : s.projectId === 'gone'
          ? undefined
          : { environment: HOST, cwd: s.cwd ?? 'C:\\Users\\user' },
    program: (run) => ({
      file: run.place.environment.kind === 'wsl' ? 'wsl.exe' : 'pwsh',
      args: [run.command],
      cwd: run.place.cwd,
      env: run.env,
    }),
    secrets,
    now: () => new Date(clock).toISOString(),
    push: (runs) => pushed.push([...runs]),
    probe: (port) => Promise.resolve(options.probes?.[port]?.shift() ?? 'closed'),
    listeners: () => {
      listenerCalls += 1;
      return Promise.resolve(options.listeners ?? []);
    },
    runCheck: () => Promise.resolve({ code: options.checks?.shift() ?? 0 }),
    notify: (svc, reason) => notified.push(`${svc.name}: ${reason.code}`),
    notice: (message) => notices.push(message),
    timers: {
      set: (run, ms) => {
        pending.push({ run, ms });
        return run;
      },
      clear: (handle) => {
        const i = pending.findIndex((p) => p.run === handle);
        if (i >= 0) pending.splice(i, 1);
      },
    },
  });
  const exit = (id: string, code: number) => runner.terminalEvent({ type: 'exit', id, code });
  const data = (id: string, text: string) =>
    runner.terminalEvent({ type: 'data', id, data: text, seq: 1 });
  /** Moves the clock, then runs the timers that were due. */
  const later = async (seconds: number) => {
    clock += seconds * 1000;
    for (const { run } of pending.splice(0)) run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    runner,
    terminals,
    pushed,
    reads,
    exit,
    data,
    later,
    notified,
    notices,
    listenerCalls: () => listenerCalls,
    last: () => pushed.at(-1) ?? [],
  };
}

describe('ServiceRunner', () => {
  it('starts a service in a terminal of its own, its secrets read from the store', async () => {
    const t = setup(
      [
        service('api', {
          variables: [
            { name: 'MODE', value: 'dev' },
            { name: 'API_TOKEN', secret: true },
          ],
        }),
      ],
      { 'dranops/service/api/API_TOKEN': 'fabricated-token' },
    );
    expect(await t.runner.start('api')).toEqual({ ok: true });
    const spec = t.terminals.opened.get('service-api-1');
    expect(spec).toMatchObject({
      file: 'pwsh',
      args: ['run api'],
      cwd: 'C:\\Users\\user',
      env: { MODE: 'dev', API_TOKEN: 'fabricated-token' },
    });
    expect(spec?.args.join(' ')).not.toContain('fabricated-token');
    expect(t.reads).toEqual([['dranops/service/api/API_TOKEN']]);
    expect(t.last()).toEqual([
      {
        id: 'api',
        state: 'running',
        terminalId: 'service-api-1',
        startedAt: NOW,
        health: { state: 'healthy' },
      },
    ]);
  });

  it('asks the credential store nothing for a service without secrets', async () => {
    const t = setup([service('web', { variables: [{ name: 'MODE', value: 'dev' }] })]);
    await t.runner.start('web');
    expect(t.reads).toEqual([]);
  });

  it('refuses to start without a secret it needs, names it, and opens nothing', async () => {
    const t = setup([service('api', { variables: [{ name: 'API_TOKEN', secret: true }] })]);
    expect(await t.runner.start('api')).toEqual({
      ok: false,
      error: { key: 'service.secret-missing', params: { name: 'API_TOKEN' } },
    });
    expect(t.terminals.opened.size).toBe(0);
  });

  it('says why when the credential store cannot be read', async () => {
    const t = setup(
      [service('api', { variables: [{ name: 'API_TOKEN', secret: true }] })],
      {},
      'The Windows credential store could not be used: x',
    );
    expect(await t.runner.start('api')).toEqual({
      ok: false,
      error: {
        key: 'service.secrets-unavailable',
        params: { reason: 'The Windows credential store could not be used: x' },
      },
    });
  });

  it("runs a project's service on the project's side, and refuses one whose project is gone", async () => {
    const t = setup([
      service('dev', { projectId: 'p-wsl' }),
      service('old', { projectId: 'gone' }),
    ]);
    await t.runner.start('dev');
    expect(t.terminals.opened.get('service-dev-1')).toMatchObject({
      file: 'wsl.exe',
      cwd: '/home/user/web',
    });
    expect(await t.runner.start('old')).toEqual({
      ok: false,
      error: { key: 'service.project-missing' },
    });
  });

  it('starts the startup services, and only those', async () => {
    const t = setup([
      service('tunnel', { start: 'startup' }),
      service('dev'),
      service('db', { start: 'startup' }),
    ]);
    await t.runner.startAll();
    expect([...t.terminals.opened.keys()]).toEqual(['service-tunnel-1', 'service-db-1']);
  });

  it('refuses to start a service that runs, and one it does not know', async () => {
    const t = setup([service('api')]);
    await t.runner.start('api');
    expect(await t.runner.start('api')).toEqual({
      ok: false,
      error: { key: 'service.running', params: { name: 'api' } },
    });
    expect(await t.runner.start('nope')).toEqual({ ok: false, error: { key: 'service.unknown' } });
  });

  it('says the service stopped when the user stops it, and exited with its code when it ends alone', async () => {
    const t = setup([service('api'), service('web')]);
    await t.runner.start('api');
    await t.runner.start('web');
    t.runner.stop('api');
    expect(t.terminals.closed).toEqual(['service-api-1']);
    t.exit('service-api-1', 1);
    t.exit('service-web-1', 255);
    expect(t.last()).toEqual([
      {
        id: 'api',
        state: 'stopped',
        terminalId: 'service-api-1',
        startedAt: NOW,
        endedAt: NOW,
        health: { state: 'stopped' },
      },
      {
        id: 'web',
        state: 'exited',
        terminalId: 'service-web-1',
        startedAt: NOW,
        endedAt: NOW,
        exitCode: 255,
        health: { state: 'failing', reason: { code: 'exited', params: { code: '255' } } },
      },
    ]);
    // A service that ends by itself is a failure, told once; a stop is none.
    expect(t.notified).toEqual(['web: exited']);
    // An exit of a terminal that is not a service's is not the runner's.
    expect(t.runner.terminalEvent({ type: 'exit', id: 'shell-x', code: 0 })).toBe(false);
  });

  it('restarts a service: stopped, then started again with its definition as it is now', async () => {
    const definitions = [service('api')];
    const t = setup(definitions);
    await t.runner.start('api');
    definitions[0] = service('api', { command: 'run api --watch' });
    expect(await t.runner.restart('api')).toEqual({ ok: true });
    expect(t.terminals.closed).toEqual(['service-api-1']);
    expect(t.terminals.opened.get('service-api-2')?.args).toEqual(['run api --watch']);
    // The exit of the terminal closed for the restart does not end the new run.
    t.exit('service-api-1', 1);
    expect(t.last()[0]?.state).toBe('running');
  });

  it('says why a terminal could not be opened', async () => {
    const t = setup([service('api')]);
    t.terminals.refuse = true;
    expect(await t.runner.start('api')).toEqual({
      ok: false,
      error: { key: 'service.cannot-start', params: { reason: 'cannot start' } },
    });
    expect(t.last()).toEqual([]);
  });

  it('refuses to start on a port that is taken, and names who holds it', async () => {
    const t = setup([service('web', { port: 5173 }), service('plain')], {}, undefined, {
      listeners: [{ port: 5173, side: 'wsl:Ubuntu-22.04', pid: 311, name: 'python3' }],
    });
    expect(await t.runner.start('web')).toEqual({
      ok: false,
      error: {
        key: 'health.port-taken',
        params: { port: '5173', process: 'python3', pid: '311', side: 'wsl:Ubuntu-22.04' },
      },
    });
    expect(t.terminals.opened.size).toBe(0);
    // A service without a port asks nothing of the system.
    await t.runner.start('plain');
    expect(t.listenerCalls()).toBe(1);
  });

  it('refuses to start on the port of another service that runs, and names it', async () => {
    const t = setup([
      service('web', { name: 'Web', port: 5173 }),
      service('web2', { name: 'Web 2', port: 5173 }),
    ]);
    await t.runner.start('web');
    expect(await t.runner.start('web2')).toEqual({
      ok: false,
      error: { key: 'health.port-taken-service', params: { port: '5173', name: 'Web' } },
    });
  });

  it('waits for a port before it starts, then starts', async () => {
    const t = setup([service('api', { waitFor: { kind: 'port', port: 5432 } })], {}, undefined, {
      probes: { 5432: ['closed', 'open'] },
    });
    expect(await t.runner.start('api')).toEqual({ ok: true });
    expect(t.terminals.opened.size).toBe(0);
    expect(t.last()).toEqual([
      { id: 'api', state: 'waiting', waitingSince: NOW, health: { state: 'starting' } },
    ]);
    // A second start while it waits is refused, as while it runs.
    expect((await t.runner.start('api')).ok).toBe(false);
    await t.later(2);
    expect(t.terminals.opened.size).toBe(0);
    await t.later(2);
    expect([...t.terminals.opened.keys()]).toEqual(['service-api-1']);
    expect(t.notices).toEqual([]);
  });

  it("waits for a pattern in another service's output", async () => {
    const t = setup([
      service('db', { name: 'Database' }),
      service('api', { waitFor: { kind: 'output', service: 'db', pattern: 'ready to accept' } }),
    ]);
    await t.runner.start('db');
    await t.runner.start('api');
    await t.later(2);
    expect(t.terminals.opened.has('service-api-1')).toBe(false);
    t.data('service-db-1', 'database system is ready ');
    t.data('service-db-1', 'to accept connections\r\n');
    await t.later(2);
    expect(t.terminals.opened.has('service-api-1')).toBe(true);
  });

  it('starts anyway after a minute of waiting, and says what was missing', async () => {
    const t = setup([service('api', { name: 'API', waitFor: { kind: 'port', port: 5432 } })]);
    await t.runner.start('api');
    await t.later(30);
    expect(t.terminals.opened.size).toBe(0);
    await t.later(30);
    expect([...t.terminals.opened.keys()]).toEqual(['service-api-1']);
    expect(t.notices).toEqual([
      { key: 'service.waited-port-closed', params: { name: 'API', port: '5432' } },
    ]);
  });

  it('stops waiting when the user stops the service', async () => {
    const t = setup([service('api', { waitFor: { kind: 'port', port: 5432 } })]);
    await t.runner.start('api');
    t.runner.stop('api');
    await t.later(60);
    expect(t.terminals.opened.size).toBe(0);
    expect(t.last()[0]?.state).toBe('stopped');
  });

  it('checks the health of what runs: a port gets a minute, then its failure is told once', async () => {
    const t = setup([service('web', { name: 'Web', port: 5173, health: { kind: 'port' } })]);
    await t.runner.start('web');
    expect(t.last()[0]?.health).toEqual({ state: 'starting' });
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({ state: 'starting' });
    await t.later(61);
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({
      state: 'failing',
      reason: { code: 'port-closed', params: { port: '5173' } },
    });
    await t.runner.checkHealth();
    expect(t.notified).toEqual(['Web: port-closed']);
  });

  it('is healthy once its port opens, and told again when it fails again', async () => {
    const t = setup(
      [service('web', { name: 'Web', port: 5173, health: { kind: 'port' } })],
      {},
      undefined,
      { probes: { 5173: ['closed', 'open', 'closed'] } },
    );
    await t.runner.start('web');
    await t.later(61);
    await t.runner.checkHealth();
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
    await t.runner.checkHealth();
    expect(t.notified).toEqual(['Web: port-closed', 'Web: port-closed']);
  });

  it('runs the check command of a service, and fails with its code', async () => {
    const t = setup(
      [service('api', { name: 'API', health: { kind: 'command', command: 'curl -f x' } })],
      {},
      undefined,
      { checks: [0, 7] },
    );
    await t.runner.start('api');
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({
      state: 'failing',
      reason: { code: 'command-failed', params: { code: '7' } },
    });
  });

  it('is healthy once the output of the service showed its pattern', async () => {
    const t = setup([service('web', { health: { kind: 'output', pattern: 'ready in \\d+' } })]);
    await t.runner.start('web');
    expect(t.last()[0]?.health).toEqual({ state: 'starting' });
    t.data('service-web-1', '  ready in 312 ms');
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
  });

  it('stays healthy when the pattern has left the output that is kept', async () => {
    const t = setup([service('web', { health: { kind: 'output', pattern: 'ready in' } })]);
    await t.runner.start('web');
    t.data('service-web-1', 'ready in 312 ms\n');
    for (let i = 0; i < 8; i += 1) t.data('service-web-1', 'request served\n'.repeat(1000));
    await t.later(120);
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
    expect(t.notified).toEqual([]);
  });

  it('fails at once when the port of a healthy service closes in its first minute', async () => {
    const t = setup([service('tunnel', { port: 5433, health: { kind: 'port' } })], {}, undefined, {
      probes: { 5433: ['open', 'closed'] },
    });
    await t.runner.start('tunnel');
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
    await t.runner.checkHealth();
    expect(t.last()[0]?.health).toMatchObject({
      state: 'failing',
      reason: { code: 'port-closed' },
    });
    expect(t.notified).toEqual(['tunnel: port-closed']);
  });

  it('restarts a service whose port is still held for a moment after its stop', async () => {
    // Seen on the real app: Windows' relay holds a distribution's port a little longer.
    const options: Options = {};
    const t = setup([service('web', { port: 5173, projectId: 'p-wsl' })], {}, undefined, options);
    await t.runner.start('web');
    options.listeners = [{ port: 5173, side: 'host', pid: 4242, name: 'wslrelay.exe' }];
    const restarted = t.runner.restart('web');
    await t.later(1);
    expect(t.terminals.opened.has('service-web-2')).toBe(false);
    options.listeners = [];
    await t.later(1);
    expect(await restarted).toEqual({ ok: true });
    expect(t.last()[0]).toMatchObject({ state: 'running', terminalId: 'service-web-2' });
  });

  it('says what holds the port when a restart waited for it in vain', async () => {
    const options: Options = {};
    const t = setup([service('web', { port: 5173 })], {}, undefined, options);
    await t.runner.start('web');
    options.listeners = [{ port: 5173, side: 'host', pid: 4242, name: 'node.exe' }];
    const restarted = t.runner.restart('web');
    for (let i = 0; i < 12; i += 1) await t.later(1);
    expect(await restarted).toMatchObject({ ok: false, error: { key: 'health.port-taken' } });
  });

  it('starts a service once when it is asked twice at the same time', async () => {
    const t = setup([service('api')]);
    const [first, second] = await Promise.all([t.runner.start('api'), t.runner.start('api')]);
    expect([first.ok, second.ok]).toEqual([true, false]);
    expect([...t.terminals.opened.keys()]).toEqual(['service-api-1']);
  });

  it('reads what a service prints while its terminal opens', async () => {
    const t = setup([service('web', { health: { kind: 'output', pattern: 'ready in' } })]);
    t.terminals.onOpen = (id) => {
      t.data(id, 'VITE ready in 312 ms');
    };
    await t.runner.start('web');
    expect(t.last()[0]?.health).toEqual({ state: 'healthy' });
  });

  it('keeps the last run when a new one cannot open its terminal', async () => {
    const t = setup([service('api')]);
    await t.runner.start('api');
    t.exit('service-api-1', 1);
    t.terminals.refuse = true;
    expect((await t.runner.start('api')).ok).toBe(false);
    expect(t.runner.states()[0]).toMatchObject({ state: 'exited', terminalId: 'service-api-1' });
  });
});
