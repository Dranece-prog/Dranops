import type { SessionFacts } from '../agent/session.js';
import {
  STATUS_ORDER,
  sessionStatus,
  type SessionStatus,
  type StatusResult,
} from '../agent/status.js';
import { sameEnvironment, type Environment } from '../domain/environment.js';
import type { Project } from '../domain/project.js';
import { locate } from '../domain/wsl-path.js';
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
}

/** Facts → rows with status and project, ordered for display (needs you first, oldest first). */
export function sessionRows(
  facts: readonly SessionFacts[],
  projects: readonly Project[],
  seen: readonly SeenMark[],
  now: string,
  rules: PathRules,
): SessionRow[] {
  const seenAt = new Map(seen.map((s) => [s.sessionId, s.seenAt]));
  const rank = (s: SessionStatus) => STATUS_ORDER.indexOf(s);
  return facts
    .map((f) => {
      const project = projectForCwd(projects, f.environment, f.cwd, rules);
      return {
        facts: f,
        status: sessionStatus(f, seenAt.get(f.sessionId), now),
        ...(project ? { project } : {}),
      };
    })
    .sort(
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
