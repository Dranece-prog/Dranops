import type { Project } from '../domain/project.js';
import { nextLocalTicketId, type Ticket, type TicketState } from '../domain/ticket.js';
import { fail, ok, type Result } from '../result.js';
import { findProject } from './projects.js';

function resolveProjects(projects: readonly Project[], refs: readonly string[]): Result<Project[]> {
  const found: Project[] = [];
  for (const ref of refs) {
    const project = findProject(projects, ref);
    if (!project) return fail(`No project "${ref}".`);
    if (!found.includes(project)) found.push(project);
  }
  return ok(found);
}

export interface NewTicket {
  /** Project keys, names or ids; the first one is the ticket's home project. */
  readonly projectRefs: readonly string[];
  readonly title: string;
  readonly body?: string;
}

export function addTicket(
  tickets: readonly Ticket[],
  projects: readonly Project[],
  input: NewTicket,
  now: string,
): Result<Ticket> {
  const title = input.title.trim();
  if (title === '') return fail('A ticket needs a title.');
  if (input.projectRefs.length === 0) return fail('A ticket needs at least one project.');
  const resolved = resolveProjects(projects, input.projectRefs);
  if (!resolved.ok) return resolved;
  const [home] = resolved.value;
  if (home === undefined) return fail('A ticket needs at least one project.');
  return ok({
    ref: { source: 'local', id: nextLocalTicketId(home.key, tickets) },
    title,
    body: input.body ?? '',
    state: 'open',
    projectIds: resolved.value.map((p) => p.id),
    createdAt: now,
    updatedAt: now,
  });
}

export function findTicket(tickets: readonly Ticket[], id: string): Ticket | undefined {
  const upper = id.toUpperCase();
  return tickets.find((t) => t.ref.id === upper);
}

export interface TicketChanges {
  readonly title?: string;
  readonly body?: string;
  readonly addProjects?: readonly string[];
  readonly removeProjects?: readonly string[];
  readonly state?: TicketState;
}

export function editTicket(
  ticket: Ticket,
  projects: readonly Project[],
  changes: TicketChanges,
  now: string,
): Result<Ticket> {
  if (
    ticket.ref.source === 'github' &&
    (changes.title !== undefined || changes.body !== undefined)
  ) {
    return fail(`${ticket.ref.id} is a GitHub issue: change its title or text on GitHub.`);
  }
  let title = ticket.title;
  if (changes.title !== undefined) {
    title = changes.title.trim();
    if (title === '') return fail('A ticket needs a title.');
  }
  if (changes.state !== undefined && changes.state === ticket.state) {
    return fail(`${ticket.ref.id} is already ${ticket.state}.`);
  }
  let projectIds = [...ticket.projectIds];
  const added = resolveProjects(projects, changes.addProjects ?? []);
  if (!added.ok) return added;
  for (const p of added.value) if (!projectIds.includes(p.id)) projectIds.push(p.id);
  const removed = resolveProjects(projects, changes.removeProjects ?? []);
  if (!removed.ok) return removed;
  const removedIds = new Set(removed.value.map((p) => p.id));
  projectIds = projectIds.filter((id) => !removedIds.has(id));
  if (projectIds.length === 0) return fail('A ticket needs at least one project.');

  return ok({
    ...ticket,
    title,
    body: changes.body ?? ticket.body,
    state: changes.state ?? ticket.state,
    projectIds,
    updatedAt: now,
  });
}

/** Replace one ticket in a list, keeping order. */
export function replaceTicket(tickets: readonly Ticket[], updated: Ticket): Ticket[] {
  return tickets.map((t) => (t.ref.id === updated.ref.id ? updated : t));
}
