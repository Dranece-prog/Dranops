import type { SessionFacts } from '../agent/session.js';
import { sameEnvironment, type Environment } from '../domain/environment.js';
import { currentSessionId, withSession, type Instance } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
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
}

/**
 * A ticket starts in its home project (the first one) unless another of its
 * projects is chosen; a project alone starts there; neither starts where the
 * user is.
 */
export function planStart(
  input: { readonly project?: string; readonly ticket?: string },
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
  const ticketProjects = (ticket?.projectIds ?? [])
    .map((id) => projects.find((p) => p.id === id))
    .filter((p): p is Project => p !== undefined);

  let main: Project | undefined;
  if (input.project !== undefined) {
    main = findProject(projects, input.project);
    if (!main) return fail(`No project "${input.project}".`);
    if (ticket && !ticket.projectIds.includes(main.id)) {
      return fail(`${ticket.ref.id} does not concern project ${main.key}.`);
    }
  } else if (ticket) {
    main = ticketProjects[0];
    if (!main) return fail(`${ticket.ref.id} has no registered project left.`);
  }

  if (!main) {
    return ok({ projectIds: [], environment: here.environment, cwd: here.cwd, extraDirs: [] });
  }
  const environment = main.environment;
  const others = ticketProjects.filter(
    (p) => p.id !== main.id && sameEnvironment(p.environment, environment),
  );
  return ok({
    projectIds: [main.id, ...others.map((p) => p.id)],
    ...(ticket ? { ticket: ticket.ref } : {}),
    environment,
    cwd: main.path,
    extraDirs: others.map((p) => p.path),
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

/** Beyond this a description is cut: a command line on Windows holds 32,767 characters. */
export const MAX_TICKET_BODY = 20_000;

/**
 * First message of a session started for a ticket. The ticket's content is given
 * to the agent directly. Without a request of their own, the user asks for the
 * ticket to be handled; with one (a review, a test), the ticket is its context.
 */
export function ticketPrompt(
  ticket: Ticket,
  options: { readonly request?: string; readonly otherFolders?: readonly string[] } = {},
): string {
  const { request, otherFolders = [] } = options;
  const body = ticket.body.trim();
  const description =
    body === ''
      ? '(no description)'
      : body.length <= MAX_TICKET_BODY
        ? body
        : `${body.slice(0, MAX_TICKET_BODY)}\n[description cut by Dranops: too long]`;
  const heading = `${ticket.ref.id}: ${ticket.title}`;
  return [
    request === undefined ? `Work on ticket ${heading}` : `This session is about ticket ${heading}`,
    description,
    ...(otherFolders.length > 0
      ? [`The ticket also concerns these folders:\n${otherFolders.map((f) => `- ${f}`).join('\n')}`]
      : []),
    request ??
      'Analyse the ticket, then carry it out. Ask me whenever something is unclear or a choice is mine to make.',
  ].join('\n\n');
}
