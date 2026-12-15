// The services the app runs: each run in a terminal of its own, in the same
// pseudo-terminal service as the instances' terminals, so its output, search
// and copy work the same way. A service may wait for a port or for another
// service's output before it starts, and its health is checked while it runs.
// Everything it touches is given, so it is tested without processes.

import {
  failuresToNotify,
  HEALTH_INTERVAL_MS,
  portConflict,
  secretKey,
  serviceEnvironment,
  serviceHealth,
  waitDecision,
  type Health,
  type HealthReason,
  type Listener,
  type SecretStore,
  type Service,
} from '@dranops/core';

import type { Message } from '../shared/contract.js';
import type { HostEvent } from './pty-host.js';
import type { Timers } from './scheduler.js';
import type { Program, ServicePlace } from './shells.js';
import type { Terminals } from './terminals.js';

const COLS = 120;
const ROWS = 30;
/** How often a waiting service looks again for what it waits for. */
const WAIT_POLL_MS = 2000;
/** A restart looks this many times, a second apart, for its port to be free again. */
const RESTART_TRIES = 10;
const RESTART_PAUSE_MS = 1000;
/** The end of a service's output kept to look for patterns in. */
const OUTPUT_KEPT = 64 * 1024;

/** Where a service stands, and how healthy it is. */
export interface ServiceRun {
  readonly id: string;
  /** Waiting for what it needs, running, stopped by the user, or ended by itself. */
  readonly state: 'waiting' | 'running' | 'stopped' | 'exited';
  readonly terminalId?: string;
  readonly waitingSince?: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly exitCode?: number;
  readonly health: Health;
}

export interface ServiceRunnerDeps {
  readonly terminals: Terminals;
  readonly services: () => Promise<readonly Service[]>;
  /** The side and folder a service runs in; undefined when its project is gone. */
  readonly place: (
    service: Service,
  ) => ServicePlace | undefined | Promise<ServicePlace | undefined>;
  readonly program: (run: {
    readonly command: string;
    readonly place: ServicePlace;
    readonly env: Readonly<Record<string, string>>;
  }) => Program;
  readonly secrets: SecretStore;
  readonly now: () => string;
  readonly push: (runs: readonly ServiceRun[]) => void;
  /** Whether something listens on the port, as seen from Windows. */
  readonly probe: (port: number) => Promise<'open' | 'closed'>;
  /** Every process listening on a port, on Windows and in the distributions that run. */
  readonly listeners: () => Promise<readonly Listener[]>;
  /** Runs a service's check command on its side; its exit code. */
  readonly runCheck: (
    service: Service,
    place: ServicePlace,
    env: Readonly<Record<string, string>>,
  ) => Promise<{ code: number }>;
  /** Tells the user a service started failing, once per failure. */
  readonly notify: (service: Service, reason: HealthReason) => void;
  readonly notice: (message: Message) => void;
  readonly timers: Timers;
}

type Started = { ok: true } | { ok: false; error: Message };

interface Entry {
  run: ServiceRun;
  /** The definition it was started with. */
  readonly service: Service;
  readonly place: ServicePlace;
  readonly env: Readonly<Record<string, string>>;
  output: string;
  /** Found healthy since it started. */
  wasHealthy?: boolean;
  port?: 'open' | 'closed';
  command?: { code: number };
  waitTimer?: unknown;
}

// Terminal escapes (colours, titles) left out of the output patterns are looked for in.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b./g;

export class ServiceRunner {
  private readonly entries = new Map<string, Entry>();
  /** Terminals closed on purpose: their exit is a stop, not an end. */
  private readonly stopping = new Set<string>();
  /** How many times each service was started, for a terminal id of each run's own. */
  private readonly started = new Map<string, number>();
  /** The services a start is under way for: a second one is refused. */
  private readonly starting = new Set<string>();
  private checkTimer: unknown;

  constructor(private readonly deps: ServiceRunnerDeps) {}

  /** The services that start with the app, in their order. */
  async startAll(): Promise<void> {
    for (const service of await this.deps.services()) {
      if (service.start !== 'startup') continue;
      const started = await this.start(service.id);
      if (!started.ok) this.deps.notice(started.error);
    }
  }

  /** Checks the health of what runs now, then every 20 s. */
  startChecks(): void {
    if (this.checkTimer !== undefined) return;
    const pass = () => {
      void this.checkHealth().finally(() => {
        this.checkTimer = this.deps.timers.set(pass, HEALTH_INTERVAL_MS);
      });
    };
    this.checkTimer = this.deps.timers.set(pass, HEALTH_INTERVAL_MS);
  }

  stopChecks(): void {
    this.deps.timers.clear(this.checkTimer);
    this.checkTimer = undefined;
  }

  async start(id: string): Promise<Started> {
    const all = await this.deps.services();
    const service = all.find((s) => s.id === id);
    if (!service) return { ok: false, error: { key: 'service.unknown' } };
    const current = this.entries.get(id)?.run.state;
    if (current === 'running' || current === 'waiting' || this.starting.has(id)) {
      return { ok: false, error: { key: 'service.running', params: { name: service.name } } };
    }
    this.starting.add(id);
    try {
      return await this.begin(service, all);
    } finally {
      this.starting.delete(id);
    }
  }

  private async begin(service: Service, all: readonly Service[]): Promise<Started> {
    const { id } = service;
    const place = await this.deps.place(service);
    if (!place) return { ok: false, error: { key: 'service.project-missing' } };
    if (service.port !== undefined) {
      const conflict = portConflict(service, {
        services: all,
        running: [...this.entries.values()]
          .filter((e) => e.run.state === 'running' || e.run.state === 'waiting')
          .map((e) => e.run.id),
        listeners: await this.deps.listeners(),
      });
      if (conflict !== undefined) {
        return { ok: false, error: { key: `health.${conflict.code}`, params: conflict.params } };
      }
    }
    const env = await this.environment(service);
    if (!env.ok) return env;
    const entry: Entry = {
      service,
      place,
      env: env.env,
      output: '',
      run: { id, state: 'waiting', waitingSince: this.deps.now(), health: { state: 'starting' } },
    };
    if (service.waitFor === undefined) return this.launch(entry);
    this.entries.set(id, entry);
    this.publish();
    this.waitAgain(entry);
    return { ok: true };
  }

  /** Stops a service the user asked to stop, or its wait; it is not an end to report. */
  stop(id: string): void {
    const entry = this.entries.get(id);
    if (entry === undefined) return;
    if (entry.run.state === 'waiting') {
      this.deps.timers.clear(entry.waitTimer);
      entry.waitTimer = undefined;
    } else if (entry.run.state === 'running' && entry.run.terminalId !== undefined) {
      this.stopping.add(entry.run.terminalId);
      this.deps.terminals.close(entry.run.terminalId);
    } else {
      return;
    }
    entry.run = {
      ...entry.run,
      state: 'stopped',
      endedAt: this.deps.now(),
      health: { state: 'stopped' },
    };
    this.publish();
  }

  /** Stops it if it runs, then starts it with its definition as it is now. */
  async restart(id: string): Promise<Started> {
    this.stop(id);
    // Its own port may still be held for a moment: by the process that ends, or
    // by the relay Windows keeps a little longer for a port of a distribution.
    for (let attempt = 1; ; attempt += 1) {
      const started = await this.start(id);
      if (started.ok || started.error.key !== 'health.port-taken') return started;
      if (attempt >= RESTART_TRIES) return started;
      await new Promise<void>((resolve) => {
        this.deps.timers.set(resolve, RESTART_PAUSE_MS);
      });
    }
  }

  /** Looks at the health of every running service now. */
  async checkHealth(): Promise<void> {
    const running = [...this.entries.values()].filter((e) => e.run.state === 'running');
    await Promise.all(
      running.map(async (entry) => {
        const { service } = entry;
        if (service.health.kind === 'port' && service.port !== undefined) {
          entry.port = await this.deps.probe(service.port);
        }
        if (service.health.kind === 'command') {
          entry.command = await this.deps
            .runCheck(service, entry.place, entry.env)
            .catch(() => ({ code: -1 }));
        }
      }),
    );
    for (const entry of running) this.judge(entry);
    this.publish();
  }

  /** Takes the terminal events that are a service's; false for any other. */
  terminalEvent(event: HostEvent): boolean {
    if (!event.id.startsWith('service-')) return false;
    const entry = [...this.entries.values()].find((e) => e.run.terminalId === event.id);
    if (event.type === 'data') {
      if (entry?.run.state !== 'running') return true;
      entry.output = (entry.output + event.data.replace(ESCAPES, '')).slice(-OUTPUT_KEPT);
      if (entry.service.health.kind === 'output' && entry.run.health.state !== 'healthy') {
        this.judge(entry);
        this.publish();
      }
      return true;
    }
    // A terminal closed on purpose, for a stop or a restart, ends no run.
    if (this.stopping.delete(event.id) || entry?.run.state !== 'running') return true;
    entry.run = {
      ...entry.run,
      state: 'exited',
      endedAt: this.deps.now(),
      exitCode: event.code,
    };
    this.judge(entry);
    this.publish();
    return true;
  }

  states(): ServiceRun[] {
    return [...this.entries.values()].map((e) => e.run);
  }

  /** The service's variables, secrets read from the credential store. */
  private async environment(
    service: Service,
  ): Promise<{ ok: true; env: Record<string, string> } | { ok: false; error: Message }> {
    const keys = service.variables
      .filter((v) => v.secret === true)
      .map((v) => secretKey(service.id, v.name));
    let stored: ReadonlyMap<string, string> = new Map();
    if (keys.length > 0) {
      try {
        stored = await this.deps.secrets.read(keys);
      } catch (error) {
        return {
          ok: false,
          error: {
            key: 'service.secrets-unavailable',
            params: { reason: error instanceof Error ? error.message : String(error) },
          },
        };
      }
    }
    const env = serviceEnvironment(service, stored);
    return env.ok
      ? { ok: true, env: env.value }
      : { ok: false, error: { key: 'service.secret-missing', params: { name: env.error } } };
  }

  private waitAgain(entry: Entry): void {
    entry.waitTimer = this.deps.timers.set(() => {
      void this.lookAgain(entry);
    }, WAIT_POLL_MS);
  }

  private async lookAgain(entry: Entry): Promise<void> {
    entry.waitTimer = undefined;
    const condition = entry.service.waitFor;
    // The user may stop the wait while a probe runs.
    const waiting = () => entry.run.state === 'waiting';
    if (!waiting() || condition === undefined) return;
    const seen =
      condition.kind === 'port'
        ? { port: await this.deps.probe(condition.port) }
        : { output: this.entries.get(condition.service)?.output ?? '' };
    if (!waiting()) return;
    const decision = waitDecision(condition, seen, entry.run.waitingSince ?? '', this.deps.now());
    if (decision.kind === 'wait') {
      this.waitAgain(entry);
      return;
    }
    if (decision.kind === 'timeout') {
      this.deps.notice({
        key:
          decision.reason.code === 'port-closed'
            ? 'service.waited-port-closed'
            : 'service.waited-pattern-not-seen',
        params: { name: entry.service.name, ...decision.reason.params },
      });
    }
    const launched = await this.launch(entry);
    if (!launched.ok) {
      this.deps.notice(launched.error);
      entry.run = { ...entry.run, state: 'stopped', health: { state: 'stopped' } };
      this.publish();
    }
  }

  private async launch(entry: Entry): Promise<Started> {
    const { service } = entry;
    const program = this.deps.program({
      command: service.command,
      place: entry.place,
      env: entry.env,
    });
    const count = (this.started.get(service.id) ?? 0) + 1;
    this.started.set(service.id, count);
    const terminalId = `service-${service.id}-${String(count)}`;
    // Running before its terminal opens: what it prints at once is read too.
    const before = this.entries.get(service.id);
    const waiting = entry.run;
    entry.run = {
      id: service.id,
      state: 'running',
      terminalId,
      startedAt: this.deps.now(),
      health: { state: 'starting' },
    };
    this.entries.set(service.id, entry);
    const opened = await this.deps.terminals.open(terminalId, {
      file: program.file,
      args: program.args,
      cwd: program.cwd,
      ...(program.env !== undefined ? { env: program.env } : {}),
      cols: COLS,
      rows: ROWS,
    });
    if (!opened.ok) {
      // The last run stays as it was; a wait that ends here is the caller's to close.
      if (before !== undefined && before !== entry) this.entries.set(service.id, before);
      else if (before === entry) entry.run = waiting;
      else this.entries.delete(service.id);
      return {
        ok: false,
        error: { key: 'service.cannot-start', params: { reason: opened.error } },
      };
    }
    this.judge(entry);
    this.publish();
    return { ok: true };
  }

  /** The service's health from what was seen; a new failure is told once. */
  private judge(entry: Entry): void {
    const before = entry.run.health;
    const { run } = entry;
    const health = serviceHealth(entry.service, {
      ...(run.startedAt !== undefined && run.state !== 'waiting'
        ? {
            run: {
              state: run.state,
              startedAt: run.startedAt,
              ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}),
            },
          }
        : {}),
      ...(entry.port !== undefined ? { port: entry.port } : {}),
      ...(entry.command !== undefined ? { command: entry.command } : {}),
      output: entry.output,
      ...(entry.wasHealthy === true ? { wasHealthy: true } : {}),
      now: this.deps.now(),
    });
    if (health.state === 'healthy') entry.wasHealthy = true;
    entry.run = { ...entry.run, health };
    const told = failuresToNotify(new Map([[run.id, before]]), new Map([[run.id, health]]));
    if (told.length > 0 && health.state === 'failing')
      this.deps.notify(entry.service, health.reason);
  }

  private publish(): void {
    this.deps.push(this.states());
  }
}
