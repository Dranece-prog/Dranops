// Whether a service is healthy, and why not: pure decisions over what was
// seen (its run, its port, its output, its check command, the clock). A
// failing service is never silent: its reason is shown, and the user is told
// once per failure.

import type { Service, WaitCondition } from '../domain/service.js';

/** How often the health of a running service is checked. */
export const HEALTH_INTERVAL_MS = 20_000;
/** How long a service, or a launch, waits for what it needs before it starts anyway. */
export const WAIT_TIMEOUT_MS = 60_000;
/** How long a service that just started may take to show it is healthy. */
export const STARTUP_GRACE_MS = 60_000;

export type HealthReasonCode =
  | 'exited'
  | 'port-closed'
  | 'pattern-not-seen'
  | 'command-failed'
  | 'port-taken-service'
  | 'port-taken';

/** Why a service fails, for the window to say in the user's language. */
export interface HealthReason {
  readonly code: HealthReasonCode;
  readonly params: Readonly<Record<string, string>>;
}

export type Health =
  | { readonly state: 'stopped' }
  | { readonly state: 'starting' }
  | { readonly state: 'healthy' }
  | { readonly state: 'failing'; readonly reason: HealthReason };

/** What was seen of a service; only what its check reads is needed. */
export interface HealthFacts {
  /** Its run, if it was started since the app opened. */
  readonly run?: {
    readonly state: 'running' | 'stopped' | 'exited';
    readonly startedAt: string;
    readonly exitCode?: number;
  };
  /** Its port, as the last probe found it; absent until probed. */
  readonly port?: 'open' | 'closed';
  /** Its output since it started. */
  readonly output?: string;
  /** The last run of its check command; absent until run. */
  readonly command?: { readonly code: number };
  /** Whether it was found healthy since it started. */
  readonly wasHealthy?: boolean;
  readonly now: string;
}

/** A pattern as a regular expression; one that is not valid matches its text as written. */
function patternFound(pattern: string, output: string): boolean {
  try {
    return new RegExp(pattern).test(output);
  } catch {
    return output.includes(pattern);
  }
}

const elapsed = (since: string, now: string) => Date.parse(now) - Date.parse(since);

export function serviceHealth(service: Service, facts: HealthFacts): Health {
  const { run } = facts;
  if (run === undefined || run.state === 'stopped') return { state: 'stopped' };
  if (run.state === 'exited') {
    return {
      state: 'failing',
      reason: { code: 'exited', params: { code: String(run.exitCode ?? '') } },
    };
  }
  const graceOver = elapsed(run.startedAt, facts.now) > STARTUP_GRACE_MS;
  const { health } = service;
  switch (health.kind) {
    case 'process':
      return { state: 'healthy' };
    case 'port':
      if (facts.port === 'open') return { state: 'healthy' };
      // A port that answered and closes is a failure, however young the service.
      if (facts.port === undefined || (!graceOver && facts.wasHealthy !== true)) {
        return { state: 'starting' };
      }
      return {
        state: 'failing',
        reason: { code: 'port-closed', params: { port: String(service.port ?? '') } },
      };
    case 'output':
      // Seen once is enough: only the end of the output is kept.
      if (facts.wasHealthy === true || patternFound(health.pattern, facts.output ?? '')) {
        return { state: 'healthy' };
      }
      if (!graceOver) return { state: 'starting' };
      return {
        state: 'failing',
        reason: { code: 'pattern-not-seen', params: { pattern: health.pattern } },
      };
    case 'command':
      if (facts.command === undefined) return { state: 'starting' };
      return facts.command.code === 0
        ? { state: 'healthy' }
        : {
            state: 'failing',
            reason: { code: 'command-failed', params: { code: String(facts.command.code) } },
          };
  }
}

/** The services that start failing now: each failure is notified once. */
export function failuresToNotify(
  before: ReadonlyMap<string, Health>,
  now: ReadonlyMap<string, Health>,
): string[] {
  return [...now]
    .filter(([id, health]) => health.state === 'failing' && before.get(id)?.state !== 'failing')
    .map(([id]) => id);
}

export type WaitDecision =
  | { readonly kind: 'wait' }
  | { readonly kind: 'go' }
  /** Waited long enough: start anyway, and say what was missing. */
  | { readonly kind: 'timeout'; readonly reason: HealthReason };

/** Whether what a service or a launch waits for is there, given when the wait began. */
export function waitDecision(
  condition: WaitCondition,
  seen: { readonly port?: 'open' | 'closed'; readonly output?: string },
  since: string,
  now: string,
): WaitDecision {
  const there =
    condition.kind === 'port'
      ? seen.port === 'open'
      : patternFound(condition.pattern, seen.output ?? '');
  if (there) return { kind: 'go' };
  if (elapsed(since, now) < WAIT_TIMEOUT_MS) return { kind: 'wait' };
  return {
    kind: 'timeout',
    reason:
      condition.kind === 'port'
        ? { code: 'port-closed', params: { port: String(condition.port) } }
        : { code: 'pattern-not-seen', params: { pattern: condition.pattern } },
  };
}

/** What Windows runs to forward a port opened in WSL; it holds the port on Windows too. */
const RELAY = 'wslrelay.exe';

/** A process listening on a port, on Windows or in a distribution. */
export interface Listener {
  readonly port: number;
  /** `host` or `wsl:<distro>`. */
  readonly side: string;
  readonly pid: number;
  readonly name: string;
}

/**
 * What already holds the port a service is about to use: another service of
 * Dranops that runs, named, or any process listening on it, named with its
 * pid and side. A port taken in a distribution is taken on Windows too, since
 * WSL forwards it.
 */
export function portConflict(
  service: Service,
  context: {
    readonly services: readonly Service[];
    /** The ids of the services that run. */
    readonly running: readonly string[];
    readonly listeners: readonly Listener[];
  },
): HealthReason | undefined {
  const { port } = service;
  if (port === undefined) return undefined;
  const other = context.services.find(
    (s) => s.id !== service.id && s.port === port && context.running.includes(s.id),
  );
  if (other !== undefined) {
    return { code: 'port-taken-service', params: { port: String(port), name: other.name } };
  }
  if (context.running.includes(service.id)) return undefined;
  // Windows forwards a port opened in WSL through its relay: name the real process.
  const holders = context.listeners.filter((l) => l.port === port);
  const listener = holders.find((l) => l.name.toLowerCase() !== RELAY) ?? holders[0];
  if (listener === undefined) return undefined;
  return {
    code: 'port-taken',
    params: {
      port: String(port),
      process: listener.name,
      pid: String(listener.pid),
      side: listener.side,
    },
  };
}
