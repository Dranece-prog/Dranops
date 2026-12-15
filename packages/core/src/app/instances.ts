import type { SessionFacts } from '../agent/session.js';
import { HOST, sameEnvironment, type Environment } from '../domain/environment.js';
import { currentSessionId, withSession, type Instance } from '../domain/instance.js';
import type { AgentSide, Project } from '../domain/project.js';
import { toWslUnc } from '../domain/wsl-path.js';
import type { Ticket, TicketRef } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';
import { findProject } from './projects.js';
import { findTicket } from './tickets.js';

/** Where a new instance runs and what it is about. */
export interface StartPlan {
  readonly projectIds: readonly string[];
  readonly ticket?: TicketRef;
  readonly environment: Environment;
  readonly cwd: string;
  /** Folders of the ticket's other projects, in the same environment. */
  readonly extraDirs: readonly string[];
  /**
   * Keys of the ticket's projects on the other side (Windows against a
   * distribution, or two distributions): one session cannot work in both.
   */
  readonly leftOut?: readonly string[];
}

/**
 * A ticket starts in its home project (the first one) unless another of its
 * projects is chosen; a project alone starts there; neither starts where the
 * user is.
 */
export function planStart(
  input: {
    readonly project?: string;
    readonly ticket?: string;
    /** More projects for the session, beyond the ticket's. */
    readonly add?: readonly string[];
    /** Projects of the ticket the session leaves out. */
    readonly without?: readonly string[];
  },
  projects: readonly Project[],
  tickets: readonly Ticket[],
  here: { readonly environment: Environment; readonly cwd: string },
): Result<StartPlan> {
  let ticket: Ticket | undefined;
  if (input.ticket !== undefined) {
    ticket = findTicket(tickets, input.ticket);
    if (!ticket) return fail(`No ticket ${input.ticket}.`);
    if (ticket.state === 'closed') return fail(`${ticket.ref.id} is closed: reopen it first.`);
  }
  const named = (refs: readonly string[] | undefined): Result<Project[]> => {
    const found: Project[] = [];
    for (const ref of refs ?? []) {
      const p = findProject(projects, ref);
      if (!p) return fail(`No project "${ref}".`);
      found.push(p);
    }
    return ok(found);
  };
  const added = named(input.add);
  if (!added.ok) return added;
  const left = named(input.without);
  if (!left.ok) return left;
  const unwanted = new Set(left.value.map((p) => p.id));
  const wanted = [
    ...(ticket?.projectIds ?? [])
      .map((id) => projects.find((p) => p.id === id))
      .filter((p): p is Project => p !== undefined),
    ...added.value,
  ].filter((p, i, all) => !unwanted.has(p.id) && all.findIndex((q) => q.id === p.id) === i);

  let main: Project | undefined;
  if (input.project !== undefined) {
    main = findProject(projects, input.project);
    if (!main) return fail(`No project "${input.project}".`);
    if (ticket && !ticket.projectIds.includes(main.id)) {
      return fail(`${ticket.ref.id} does not concern project ${main.key}.`);
    }
  } else if (ticket) {
    main = wanted[0];
    if (!main) return fail(`${ticket.ref.id} has no registered project left.`);
  }

  if (!main) {
    return ok({ projectIds: [], environment: here.environment, cwd: here.cwd, extraDirs: [] });
  }
  const environment = main.environment;
  const rest = wanted.filter((p) => p.id !== main.id);
  const others = rest.filter((p) => sameEnvironment(p.environment, environment));
  const leftOut = rest.filter((p) => !others.includes(p)).map((p) => p.key);
  return ok({
    projectIds: [main.id, ...others.map((p) => p.id)],
    ...(ticket ? { ticket: ticket.ref } : {}),
    environment,
    cwd: main.path,
    extraDirs: others.map((p) => p.path),
    ...(leftOut.length > 0 ? { leftOut } : {}),
  });
}

/** Append the new ids of a conversation that moved (the old transcript points to it). */
export function followMoves(
  instance: Instance,
  facts: readonly SessionFacts[],
  now: string,
): Instance {
  let result = instance;
  for (;;) {
    const current = currentSessionId(result);
    const next = facts.find((f) => f.sessionId === current)?.continuedIn;
    if (next === undefined || result.sessionIds.includes(next)) return result;
    result = withSession(result, next, now);
  }
}

/** True when one of its sessions runs, or cannot be shown not to. */
export function isRunning(instance: Instance, facts: readonly SessionFacts[]): boolean {
  return facts.some((f) => f.alive !== false && instance.sessionIds.includes(f.sessionId));
}

/** An instance by the start of its id (at least 4 characters) or by its ticket. */
export function findInstance(instances: readonly Instance[], ref: string): Result<Instance> {
  const lower = ref.toLowerCase();
  const byTicket = instances.filter((i) => i.ticket?.id.toLowerCase() === lower);
  const matches =
    byTicket.length > 0
      ? byTicket
      : ref.length >= 4
        ? instances.filter((i) => i.id.toLowerCase().startsWith(lower))
        : [];
  const [first] = matches;
  if (!first) return fail(`No instance "${ref}" (give a ticket id or at least 4 characters).`);
  if (matches.length > 1) {
    const ids = matches.map((i) => i.id.slice(0, 8)).join(', ');
    return fail(`"${ref}" matches several instances: ${ids}.`);
  }
  return ok(first);
}

/** Where the agent CLI of a start runs, and its folders as it sees them. */
export interface AgentPlace {
  readonly environment: Environment;
  readonly cwd: string;
  readonly extraDirs: readonly string[];
}

/**
 * Puts a start on the chosen side. The Windows agent CLI reaches a WSL project
 * through its UNC path; a host project has no other side.
 */
export function onAgentSide(plan: StartPlan, side: AgentSide): AgentPlace {
  const { environment, cwd, extraDirs } = plan;
  if (environment.kind === 'host' || side === 'wsl') return { environment, cwd, extraDirs };
  const unc = (linuxPath: string) => toWslUnc({ distro: environment.distro, linuxPath });
  return { environment: HOST, cwd: unc(cwd), extraDirs: extraDirs.map(unc) };
}

/**
 * The instances working on these tickets, to be a master's children: those
 * not archived, and not themselves coordinating.
 */
export function workingOn(
  instances: readonly Instance[],
  tickets: readonly TicketRef[],
): Instance[] {
  return instances.filter(
    (i) =>
      i.state !== 'archived' &&
      i.role === undefined &&
      i.ticket !== undefined &&
      tickets.some((t) => t.id === i.ticket?.id),
  );
}

/**
 * A master after a ticket, or a child, joins its feature; what it holds
 * already is not added twice. A child's ticket joins the feature with it.
 */
export function joinFeature(
  master: Instance,
  join: { readonly tickets?: readonly TicketRef[]; readonly children?: readonly Instance[] },
): Instance {
  const feature = master.feature;
  if (feature === undefined) return master;
  const tickets = [...feature.tickets];
  const children = [...feature.children];
  const addTicket = (ref: TicketRef) => {
    if (!tickets.some((t) => t.id === ref.id)) tickets.push(ref);
  };
  for (const ref of join.tickets ?? []) addTicket(ref);
  for (const child of join.children ?? []) {
    if (!children.includes(child.id)) children.push(child.id);
    if (child.ticket !== undefined) addTicket(child.ticket);
  }
  return { ...master, feature: { ...feature, tickets, children } };
}
