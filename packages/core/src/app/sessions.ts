import type { HookState } from '../agent/events.js';
import type { SessionFacts } from '../agent/session.js';
import { isFresh, type StatusFile } from '../agent/status-file.js';
import {
  STATUS_ORDER,
  sessionStatus,
  type SessionStatus,
  type StatusResult,
} from '../agent/status.js';
import { sameEnvironment, type Environment } from '../domain/environment.js';
import { currentSessionId, type Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import { locate } from '../domain/wsl-path.js';
import { isRunning } from './instances.js';
import { comparablePath, type PathRules } from './projects.js';

export interface SeenMark {
  readonly sessionId: string;
  readonly seenAt: string;
}

/** The registered project containing `cwd` in the same environment; the deepest one wins. */
export function projectForCwd(
  projects: readonly Project[],
  environment: Environment,
  cwd: string | undefined,
  rules: PathRules,
): Project | undefined {
  if (cwd === undefined) return undefined;
  // A Windows session on a WSL project records a UNC path: compare Linux paths.
  const where = locate(environment, cwd);
  const target = comparablePath(where.path, where.environment, rules);
  let best: Project | undefined;
  let bestLength = -1;
  for (const project of projects) {
    const home = locate(project.environment, project.path);
    if (!sameEnvironment(home.environment, where.environment)) continue;
    const root = comparablePath(home.path, home.environment, rules);
    const inside =
      target === root || target.startsWith(`${root}\\`) || target.startsWith(`${root}/`);
    if (inside && root.length > bestLength) {
      best = project;
      bestLength = root.length;
    }
  }
  return best;
}

export interface SessionRow {
  readonly facts: SessionFacts;
  readonly status: StatusResult;
  readonly project?: Project;
  /** Set when Dranops started this conversation. */
  readonly instance?: Instance;
  /** What the status line reported, when Dranops started the session. */
  readonly figures?: SessionFigures;
}

/** Cost of a session so far and, while it is being updated, how full its context is. */
export interface SessionFigures {
  readonly costUsd?: number;
  readonly contextPercent?: number;
}

function figuresOf(file: StatusFile | undefined, now: string): SessionFigures | undefined {
  if (!file) return undefined;
  const figures = {
    ...(file.costUsd !== undefined ? { costUsd: file.costUsd } : {}),
    // The context of a session that stopped reporting says nothing about it now.
    ...(file.contextPercent !== undefined && isFresh(file, now)
      ? { contextPercent: file.contextPercent }
      : {}),
  };
  return Object.keys(figures).length > 0 ? figures : undefined;
}

/**
 * One row per instance (its latest known session, even when nothing is left of
 * it) and one per other session, ordered with what needs the user first, oldest
 * wait first. An instance put aside shows its state while it does not run.
 */
export function sessionRows(
  facts: readonly SessionFacts[],
  projects: readonly Project[],
  seen: readonly SeenMark[],
  now: string,
  rules: PathRules,
  instances: readonly Instance[] = [],
  hooks: ReadonlyMap<string, HookState> = new Map(),
  statusFiles: ReadonlyMap<string, StatusFile> = new Map(),
): SessionRow[] {
  const seenAt = new Map(seen.map((s) => [s.sessionId, s.seenAt]));
  const rank = (s: SessionStatus) => STATUS_ORDER.indexOf(s);

  const row = (f: SessionFacts, instance?: Instance): SessionRow => {
    const own = projects.find((p) => p.id === instance?.projectIds[0]);
    const project = own ?? projectForCwd(projects, f.environment, f.cwd, rules);
    const aside =
      instance && instance.state !== 'active' && !isRunning(instance, facts)
        ? { status: instance.state, since: instance.lastSeenAt }
        : undefined;
    const figures = figuresOf(statusFiles.get(f.sessionId), now);
    return {
      facts: f,
      status: aside ?? sessionStatus(f, seenAt.get(f.sessionId), now, hooks.get(f.sessionId)),
      ...(project ? { project } : {}),
      ...(instance ? { instance } : {}),
      ...(figures ? { figures } : {}),
    };
  };

  const owned = new Set(instances.flatMap((i) => i.sessionIds));
  const rows = facts.filter((f) => !owned.has(f.sessionId)).map((f) => row(f));
  for (const instance of instances) {
    const latest = [...instance.sessionIds]
      .reverse()
      .map((id) => facts.find((f) => f.sessionId === id))
      .find((f) => f !== undefined);
    const gone: SessionFacts = {
      sessionId: currentSessionId(instance) ?? instance.id,
      environment: instance.environment,
      cwd: instance.cwd,
      alive: false,
      midTurn: false,
      lastActivityAt: instance.lastSeenAt,
    };
    rows.push(row(latest ?? gone, instance));
  }
  return rows.sort(
    (a, b) =>
      rank(a.status.status) - rank(b.status.status) ||
      (a.status.since ?? '').localeCompare(b.status.since ?? ''),
  );
}

/** Mark sessions as seen now, replacing older marks. */
export function markSeen(
  seen: readonly SeenMark[],
  ids: readonly string[],
  now: string,
): SeenMark[] {
  const kept = seen.filter((s) => !ids.includes(s.sessionId));
  return [...kept, ...ids.map((sessionId) => ({ sessionId, seenAt: now }))];
}

/** Sessions whose id starts with `prefix` (at least 4 characters, to avoid accidents). */
export function matchSessions(facts: readonly SessionFacts[], prefix: string): SessionFacts[] {
  if (prefix.length < 4) return [];
  const lower = prefix.toLowerCase();
  return facts.filter((f) => f.sessionId.toLowerCase().startsWith(lower));
}
