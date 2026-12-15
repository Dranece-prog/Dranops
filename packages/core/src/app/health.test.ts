import { describe, expect, it } from 'vitest';

import type { Service } from '../domain/service.js';
import {
  failuresToNotify,
  HEALTH_INTERVAL_MS,
  portConflict,
  serviceHealth,
  STARTUP_GRACE_MS,
  WAIT_TIMEOUT_MS,
  waitDecision,
  type HealthFacts,
} from './health.js';

const START = '2026-01-01T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(START) + seconds * 1000).toISOString();

const service = (extra: Partial<Service> = {}): Service => ({
  id: 'api',
  name: 'API',
  command: 'npm run dev',
  variables: [],
  start: 'manual',
  health: { kind: 'process' },
  createdAt: START,
  ...extra,
});

const running = (extra: Partial<HealthFacts> = {}): HealthFacts => ({
  run: { state: 'running', startedAt: START },
  now: at(5),
  ...extra,
});

describe('constants', () => {
  it('checks every 20 s, and waits 60 s at most', () => {
    expect(HEALTH_INTERVAL_MS).toBe(20_000);
    expect(WAIT_TIMEOUT_MS).toBe(60_000);
    expect(STARTUP_GRACE_MS).toBe(60_000);
  });
});

describe('serviceHealth', () => {
  it('is stopped when the user stopped it or never started it', () => {
    expect(serviceHealth(service(), { now: at(5) })).toEqual({ state: 'stopped' });
    expect(
      serviceHealth(service(), { run: { state: 'stopped', startedAt: START }, now: at(5) }),
    ).toEqual({ state: 'stopped' });
  });

  it('fails with its exit code when its process ended by itself', () => {
    expect(
      serviceHealth(service(), {
        run: { state: 'exited', startedAt: START, exitCode: 255 },
        now: at(5),
      }),
    ).toEqual({ state: 'failing', reason: { code: 'exited', params: { code: '255' } } });
  });

  it('stays healthy once its pattern was seen, whatever its output shows since', () => {
    // Only the end of a service's output is kept: the pattern leaves it in time.
    const web = service({ health: { kind: 'output', pattern: 'ready in' } });
    expect(
      serviceHealth(web, running({ output: 'noise', now: at(300), wasHealthy: true })),
    ).toEqual({ state: 'healthy' });
  });

  it('fails at once when a port that answered closes, even in its first minute', () => {
    const tunnel = service({ port: 5433, health: { kind: 'port' } });
    expect(serviceHealth(tunnel, running({ port: 'closed', now: at(30) }))).toEqual({
      state: 'starting',
    });
    expect(
      serviceHealth(tunnel, running({ port: 'closed', now: at(30), wasHealthy: true })),
    ).toEqual({ state: 'failing', reason: { code: 'port-closed', params: { port: '5433' } } });
  });

  it('is healthy while its process is alive, for a process check', () => {
    expect(serviceHealth(service(), running())).toEqual({ state: 'healthy' });
  });

  it('follows its port: starting until the grace ends, then failing while closed', () => {
    const svc = service({ health: { kind: 'port' }, port: 5173 });
    expect(serviceHealth(svc, running({ port: 'open' }))).toEqual({ state: 'healthy' });
    expect(serviceHealth(svc, running({ port: 'closed' }))).toEqual({ state: 'starting' });
    expect(serviceHealth(svc, running({ port: 'closed', now: at(61) }))).toEqual({
      state: 'failing',
      reason: { code: 'port-closed', params: { port: '5173' } },
    });
    // Not probed yet: starting, never failing on a guess.
    expect(serviceHealth(svc, running({ now: at(90) }))).toEqual({ state: 'starting' });
  });

  it('is healthy once its output showed the pattern, since it started', () => {
    const svc = service({ health: { kind: 'output', pattern: 'ready in \\d+ ms' } });
    expect(serviceHealth(svc, running({ output: 'VITE v5\r\n  ready in 312 ms\r\n' }))).toEqual({
      state: 'healthy',
    });
    expect(serviceHealth(svc, running({ output: 'compiling…' }))).toEqual({ state: 'starting' });
    expect(serviceHealth(svc, running({ output: 'compiling…', now: at(61) }))).toEqual({
      state: 'failing',
      reason: { code: 'pattern-not-seen', params: { pattern: 'ready in \\d+ ms' } },
    });
  });

  it('follows its command: healthy on 0, failing with the code otherwise', () => {
    const svc = service({ health: { kind: 'command', command: 'curl -f localhost:8080/health' } });
    expect(serviceHealth(svc, running({ command: { code: 0 } }))).toEqual({ state: 'healthy' });
    expect(serviceHealth(svc, running({ command: { code: 7 } }))).toEqual({
      state: 'failing',
      reason: { code: 'command-failed', params: { code: '7' } },
    });
    expect(serviceHealth(svc, running())).toEqual({ state: 'starting' });
  });
});

describe('failuresToNotify', () => {
  it('notifies once per failure: when a service starts failing, not while it fails', () => {
    const failing = { state: 'failing' as const, reason: { code: 'exited' as const, params: {} } };
    const first = failuresToNotify(new Map(), new Map([['api', failing]]));
    expect(first).toEqual(['api']);
    expect(failuresToNotify(new Map([['api', failing]]), new Map([['api', failing]]))).toEqual([]);
    // Healthy again, then failing again: a new failure.
    expect(
      failuresToNotify(new Map([['api', { state: 'healthy' }]]), new Map([['api', failing]])),
    ).toEqual(['api']);
    // Starting and stopped are no failures.
    expect(
      failuresToNotify(
        new Map(),
        new Map([
          ['a', { state: 'starting' }],
          ['b', { state: 'stopped' }],
        ]),
      ),
    ).toEqual([]);
  });
});

describe('waitDecision', () => {
  it('waits for a port until it opens', () => {
    const condition = { kind: 'port' as const, port: 5432 };
    expect(waitDecision(condition, { port: 'closed' }, START, at(10))).toEqual({ kind: 'wait' });
    expect(waitDecision(condition, { port: 'open' }, START, at(10))).toEqual({ kind: 'go' });
  });

  it("waits for a pattern in another service's output", () => {
    const condition = { kind: 'output' as const, service: 'db', pattern: 'ready to accept' };
    expect(waitDecision(condition, { output: 'starting' }, START, at(10))).toEqual({
      kind: 'wait',
    });
    expect(
      waitDecision(
        condition,
        { output: 'database system is ready to accept connections' },
        START,
        at(10),
      ),
    ).toEqual({ kind: 'go' });
  });

  it('starts anyway after 60 s, and says why', () => {
    const condition = { kind: 'port' as const, port: 5432 };
    expect(waitDecision(condition, { port: 'closed' }, START, at(59))).toEqual({ kind: 'wait' });
    expect(waitDecision(condition, { port: 'closed' }, START, at(60))).toEqual({
      kind: 'timeout',
      reason: { code: 'port-closed', params: { port: '5432' } },
    });
    expect(
      waitDecision({ kind: 'output', service: 'db', pattern: 'ready' }, {}, START, at(61)),
    ).toEqual({
      kind: 'timeout',
      reason: { code: 'pattern-not-seen', params: { pattern: 'ready' } },
    });
  });
});

describe('portConflict', () => {
  const web = service({ id: 'web', name: 'Web', port: 5173 });
  const services = [service({ id: 'db', name: 'Database', port: 5432 }), web];

  it('names the service of Dranops that runs on the port', () => {
    expect(
      portConflict(web, {
        services,
        running: ['db', 'web'],
        listeners: [],
      }),
    ).toBeUndefined();
    expect(
      portConflict(service({ id: 'web2', name: 'Web 2', port: 5173 }), {
        services,
        running: ['web'],
        listeners: [{ port: 5173, side: 'host', pid: 4242, name: 'node.exe' }],
      }),
    ).toEqual({ code: 'port-taken-service', params: { port: '5173', name: 'Web' } });
  });

  it('names the process that listens on the port, and its side', () => {
    expect(
      portConflict(service({ port: 8080 }), {
        services,
        running: [],
        listeners: [{ port: 8080, side: 'wsl:Ubuntu-22.04', pid: 311, name: 'python3' }],
      }),
    ).toEqual({
      code: 'port-taken',
      params: { port: '8080', process: 'python3', pid: '311', side: 'wsl:Ubuntu-22.04' },
    });
  });

  it("names the distribution's process, not the relay Windows runs for its port", () => {
    // Seen in validation: Windows forwards a port opened in WSL through wslrelay.exe.
    expect(
      portConflict(service({ port: 48751 }), {
        services,
        running: [],
        listeners: [
          { port: 48751, side: 'host', pid: 30240, name: 'wslrelay.exe' },
          { port: 48751, side: 'wsl:Ubuntu-22.04', pid: 1257, name: 'python3' },
        ],
      }),
    ).toEqual({
      code: 'port-taken',
      params: { port: '48751', process: 'python3', pid: '1257', side: 'wsl:Ubuntu-22.04' },
    });
  });

  it('has nothing to check for a service without a port, or a port that is free', () => {
    expect(portConflict(service(), { services, running: ['db'], listeners: [] })).toBeUndefined();
    expect(
      portConflict(service({ port: 9000 }), {
        services,
        running: [],
        listeners: [{ port: 9001, side: 'host', pid: 1, name: 'x' }],
      }),
    ).toBeUndefined();
  });
});
