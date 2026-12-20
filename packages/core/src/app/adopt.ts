import type { SessionFacts } from '../agent/session.js';
import type { Instance, InstanceFolder } from '../domain/instance.js';
import type { Project } from '../domain/project.js';
import type { Ticket } from '../domain/ticket.js';
import { locate } from '../domain/wsl-path.js';
import { fail, ok, type Result } from '../result.js';
import type { PathRules } from './projects.js';
import { projectForCwd } from './sessions.js';
import { findTicket } from './tickets.js';

/**
 * Makes an instance of a session started outside Dranops: its project from the
 * folder it works in, a ticket of that project if one is given. Its folder is
 * the project's own, never a worktree, and it keeps the session's id, so that
 * resuming it continues the same conversation.
 */
export function adoptSession(input: {
  readonly session: SessionFacts;
  readonly projects: readonly Project[];
  readonly tickets: readonly Ticket[];
  readonly instances: readonly Instance[];
  readonly ticket?: string;
  readonly id: string;
  readonly now: string;
  readonly rules: PathRules;
}): Result<Instance> {
  const { session } = input;
  const holder = input.instances.find((i) => i.sessionIds.includes(session.sessionId));
  if (holder) {
    return fail(
      `Session ${session.sessionId} already belongs to instance ${holder.id.slice(0, 8)}.`,
    );
  }
  const { cwd } = session;
  if (cwd === undefined) {
    return fail(`The folder of session ${session.sessionId} is unknown: it cannot be adopted.`);
  }
  const project = projectForCwd(input.projects, session.environment, cwd, input.rules);
  let ticket: Ticket | undefined;
  if (input.ticket !== undefined) {
    ticket = findTicket(input.tickets, input.ticket);
    if (!ticket) return fail(`No ticket ${input.ticket}.`);
    if (ticket.state === 'closed') return fail(`${ticket.ref.id} is closed: reopen it first.`);
    if (!project) {
      return fail(
        `Session ${session.sessionId} works in no registered project: a ticket needs one.`,
      );
    }
    if (!ticket.projectIds.includes(project.id)) {
      return fail(`${ticket.ref.id} does not concern project ${project.key}.`);
    }
  }
  // A folder is recorded in its project's environment: a Linux path for WSL.
  const folders: InstanceFolder[] = project
    ? [{ projectId: project.id, path: locate(session.environment, cwd).path, worktree: false }]
    : [];
  return ok({
    id: input.id,
    projectIds: project ? [project.id] : [],
    ...(ticket ? { ticket: ticket.ref } : {}),
    sessionIds: [session.sessionId],
    environment: session.environment,
    cwd,
    ...(folders.length > 0 ? { folders } : {}),
    state: 'active',
    createdAt: input.now,
    lastSeenAt: input.now,
    adopted: true,
  });
}

/**
 * Bringing a window to the front: done, no window found for the process,
 * refused by the system, the attempt itself failed, or the tool it needs is
 * missing (wmctrl on Linux).
 */
export type FocusOutcome = 'front' | 'no-window' | 'refused' | 'failed' | 'no-tool';

/** The process whose window shows a running session, when Windows can find it. */
export function focusTarget(session: SessionFacts): Result<number> {
  if (session.alive === false) return fail(`Session ${session.sessionId} is not running.`);
  if (session.environment.kind === 'wsl') {
    return fail(
      `Session ${session.sessionId} runs inside WSL: its window cannot be found from Windows.`,
    );
  }
  const pid = session.pids?.[0];
  if (pid === undefined) return fail(`The process of session ${session.sessionId} is unknown.`);
  return ok(pid);
}
