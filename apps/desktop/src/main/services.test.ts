import { HOST, wsl, type SecretStore, type Service } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { TerminalSpec } from './pty-host.js';
import { ServiceRunner, type ServiceRun } from './services.js';
import type { Terminals } from './terminals.js';

const NOW = '2026-01-01T10:00:00.000Z';

class FakeTerminals implements Terminals {
  readonly opened = new Map<string, TerminalSpec>();
  readonly closed: string[] = [];
  refuse = false;
  open(id: string, spec: TerminalSpec) {
    if (this.refuse) return Promise.resolve({ ok: false as const, error: 'cannot start' });
    this.opened.set(id, spec);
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

function setup(services: Service[], stored: Record<string, string> = {}, broken?: string) {
  const terminals = new FakeTerminals();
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
    now: () => NOW,
    push: (runs) => pushed.push([...runs]),
  });
  const exit = (id: string, code: number) => runner.terminalEvent({ type: 'exit', id, code });
  return { runner, terminals, pushed, reads, exit, last: () => pushed.at(-1) ?? [] };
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
      { id: 'api', state: 'running', terminalId: 'service-api-1', startedAt: NOW },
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
      { id: 'api', state: 'stopped', terminalId: 'service-api-1', startedAt: NOW, endedAt: NOW },
      {
        id: 'web',
        state: 'exited',
        terminalId: 'service-web-1',
        startedAt: NOW,
        endedAt: NOW,
        exitCode: 255,
      },
    ]);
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
});
