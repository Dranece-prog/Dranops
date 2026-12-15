// The services the app runs: each run in a terminal of its own, in the same
// pseudo-terminal service as the instances' terminals, so its output, search
// and copy work the same way. Everything it touches is given, so it is tested
// without processes.

import { secretKey, serviceEnvironment, type SecretStore, type Service } from '@dranops/core';

import type { Message } from '../shared/contract.js';
import type { HostEvent } from './pty-host.js';
import type { Program, ServicePlace } from './shells.js';
import type { Terminals } from './terminals.js';

const COLS = 120;
const ROWS = 30;

/** Where a service stands: running, stopped by the user, or ended by itself. */
export interface ServiceRun {
  readonly id: string;
  readonly state: 'running' | 'stopped' | 'exited';
  readonly terminalId: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly exitCode?: number;
}

export interface ServiceRunnerDeps {
  readonly terminals: Terminals;
  readonly services: () => Promise<readonly Service[]>;
  /** The side and folder a service runs in; undefined when its project is gone. */
  readonly place: (service: Service) => ServicePlace | undefined;
  readonly program: (run: {
    readonly command: string;
    readonly place: ServicePlace;
    readonly env: Readonly<Record<string, string>>;
  }) => Program;
  readonly secrets: SecretStore;
  readonly now: () => string;
  readonly push: (runs: readonly ServiceRun[]) => void;
}

type Started = { ok: true } | { ok: false; error: Message };

export class ServiceRunner {
  private readonly runs = new Map<string, ServiceRun>();
  /** Terminals closed on purpose: their exit is a stop, not an end. */
  private readonly stopping = new Set<string>();
  /** How many times each service was started, for a terminal id of each run's own. */
  private readonly started = new Map<string, number>();

  constructor(private readonly deps: ServiceRunnerDeps) {}

  /** The services that start with the app, in their order. */
  async startAll(): Promise<void> {
    for (const service of await this.deps.services()) {
      if (service.start === 'startup') await this.start(service.id);
    }
  }

  async start(id: string): Promise<Started> {
    const service = (await this.deps.services()).find((s) => s.id === id);
    if (!service) return { ok: false, error: { key: 'service.unknown' } };
    if (this.runs.get(id)?.state === 'running') {
      return { ok: false, error: { key: 'service.running', params: { name: service.name } } };
    }
    const place = this.deps.place(service);
    if (!place) return { ok: false, error: { key: 'service.project-missing' } };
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
    if (!env.ok) {
      return { ok: false, error: { key: 'service.secret-missing', params: { name: env.error } } };
    }
    const program = this.deps.program({ command: service.command, place, env: env.value });
    const count = (this.started.get(id) ?? 0) + 1;
    this.started.set(id, count);
    const terminalId = `service-${service.id}-${String(count)}`;
    const opened = await this.deps.terminals.open(terminalId, {
      file: program.file,
      args: program.args,
      cwd: program.cwd,
      ...(program.env !== undefined ? { env: program.env } : {}),
      cols: COLS,
      rows: ROWS,
    });
    if (!opened.ok) {
      return {
        ok: false,
        error: { key: 'service.cannot-start', params: { reason: opened.error } },
      };
    }
    this.runs.set(id, { id, state: 'running', terminalId, startedAt: this.deps.now() });
    this.publish();
    return { ok: true };
  }

  /** Stops a service the user asked to stop; it is not an end to report. */
  stop(id: string): void {
    const run = this.runs.get(id);
    if (run?.state !== 'running') return;
    this.stopping.add(run.terminalId);
    this.deps.terminals.close(run.terminalId);
    this.runs.set(id, { ...run, state: 'stopped', endedAt: this.deps.now() });
    this.publish();
  }

  /** Stops it if it runs, then starts it with its definition as it is now. */
  async restart(id: string): Promise<Started> {
    this.stop(id);
    return this.start(id);
  }

  /** Takes the terminal events that are a service's; false for any other. */
  terminalEvent(event: HostEvent): boolean {
    if (!event.id.startsWith('service-')) return false;
    if (event.type !== 'exit') return true;
    const entry = [...this.runs.values()].find((r) => r.terminalId === event.id);
    // A terminal closed on purpose, for a stop or a restart, ends no run.
    if (this.stopping.delete(event.id) || entry === undefined) return true;
    this.runs.set(entry.id, {
      ...entry,
      state: 'exited',
      endedAt: this.deps.now(),
      exitCode: event.code,
    });
    this.publish();
    return true;
  }

  states(): ServiceRun[] {
    return [...this.runs.values()];
  }

  private publish(): void {
    this.deps.push(this.states());
  }
}
