import type { Environment } from './environment.js';
import { ticketKey, type Ticket } from './ticket.js';

export interface Project {
  readonly id: string;
  /** Short upper-case key used in local ticket ids (`KEY-12`). */
  readonly key: string;
  readonly name: string;
  readonly environment: Environment;
  /** Path in the environment's native form (`C:\...` on the host, `/home/...` in WSL). */
  readonly path: string;
  readonly baseBranch?: string;
  /**
   * WSL projects only: where the agent CLI runs, the Windows one in the UNC path
   * or the one inside the distribution. Absent: the distribution's when it has
   * one, else Windows.
   */
  readonly agentSide?: AgentSide;
  /** Set when the project's tickets also come from its GitHub issues. */
  readonly github?: GithubLink;
  /** Set when the project's tickets also come from a Linear team or an Asana project. */
  readonly tracker?: TrackerLink;
  readonly createdAt: string;
}

/** A project's GitHub repository, and the key of its issues' ticket ids. */
export interface GithubLink {
  /** `<owner>/<name>`. */
  readonly repo: string;
  /** Issue 12 is the ticket `<key>-12`; never a project key nor another link's. */
  readonly key: string;
}

export const TRACKER_SERVICES = ['linear', 'asana'] as const;

/** A ticket service the agent CLI reads with its own connector. */
export type TrackerService = (typeof TRACKER_SERVICES)[number];

/** A project's Linear team or Asana project, and the key of its tickets' ids. */
export interface TrackerLink {
  readonly service: TrackerService;
  /** The Linear team key, or the Asana project's name or id. */
  readonly scope: string;
  /** Linear: the team key its issues carry. Asana: chosen when linked, tasks numbered by Dranops. */
  readonly key: string;
}

/** Every key a new ticket key must differ from: projects', links' and existing tickets'. */
export function takenTicketKeys(
  projects: readonly Project[],
  ticketIds: readonly string[] = [],
): Set<string> {
  const taken = new Set<string>();
  for (const p of projects) {
    taken.add(p.key);
    if (p.github) taken.add(p.github.key);
    if (p.tracker) taken.add(p.tracker.key);
  }
  for (const id of ticketIds) {
    const key = ticketKey(id);
    if (key !== undefined) taken.add(key);
  }
  return taken;
}

/**
 * A ticket of GitHub, Linear or Asana that no project reads any more: the link
 * that gave it was removed or moved to another service. Nothing syncs it now,
 * so it is shown as such and may be closed in Dranops.
 */
export function isDetachedTicket(
  ticket: Pick<Ticket, 'ref'>,
  projects: readonly Project[],
): boolean {
  const { source, id } = ticket.ref;
  if (source === 'local') return false;
  const key = ticketKey(id);
  return !projects.some((p) =>
    source === 'github'
      ? p.github?.key === key
      : p.tracker?.service === source && p.tracker.key === key,
  );
}

/** The open tickets among these that are detached. */
export function detachedTickets<T extends Pick<Ticket, 'ref' | 'state'>>(
  tickets: readonly T[],
  projects: readonly Project[],
): T[] {
  return tickets.filter((t) => t.state === 'open' && isDetachedTicket(t, projects));
}

export const AGENT_SIDES = ['windows', 'wsl'] as const;

export type AgentSide = (typeof AGENT_SIDES)[number];

export function parseAgentSide(text: string): AgentSide | undefined {
  return AGENT_SIDES.find((s) => s === text.toLowerCase());
}

export const PROJECT_KEY_PATTERN = /^[A-Z]{2,10}$/;

/**
 * Derive a ticket key from a project name: its letters, upper-cased, at most six.
 * Returns undefined when the name has fewer than two letters; the caller then asks
 * for an explicit key.
 */
export function deriveProjectKey(name: string): string | undefined {
  const letters = name
    .normalize('NFD')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  return letters.length >= 2 ? letters.slice(0, 6) : undefined;
}

/** Make a key unique among existing ones by appending letters (`APP`, `APPB`, `APPC`...). */
export function uniqueProjectKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (const suffix of 'BCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const candidate = `${base.slice(0, 9)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`No free project key derived from ${base}`);
}
