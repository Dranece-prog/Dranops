import type { Environment } from './environment.js';
import { fail, ok, type Result } from '../result.js';
import type { InstanceRole } from './role.js';
import type { SupportRequest } from './support.js';
import type { TicketRef } from './ticket.js';

/**
 * - `active`: the user works with it; its session may be running or not.
 * - `sleeping`: put aside, kept ready to resume.
 * - `archived`: done; hidden from the usual lists, can still be resumed.
 */
export type InstanceState = 'active' | 'sleeping' | 'archived';

/** A folder an instance works in. */
export interface InstanceFolder {
  readonly projectId: string;
  /** In the project's own environment: a Linux path for a WSL project. */
  readonly path: string;
  /** A worktree Dranops created for the instance, rather than the project folder. */
  readonly worktree: boolean;
  /** The branch Dranops put it on, if any. */
  readonly branch?: string;
}

/** One piece of work Dranops started: an agent conversation tied to projects and maybe a ticket. */
export interface Instance {
  readonly id: string;
  /** Projects it works on; empty for a session outside any project. */
  readonly projectIds: readonly string[];
  readonly ticket?: TicketRef;
  /** Session ids, oldest first: a conversation that moves gets a new id. */
  readonly sessionIds: readonly string[];
  /** Where the agent CLI runs and its working directory there. */
  readonly environment: Environment;
  readonly cwd: string;
  /** Its folders, main project first; absent on instances recorded before v3. */
  readonly folders?: readonly InstanceFolder[];
  readonly state: InstanceState;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  /** For the orchestrator, a master or a support session: its session only reads and proposes. */
  readonly role?: InstanceRole;
  /** A master's feature. */
  readonly feature?: Feature;
  /** A support session's request. */
  readonly support?: SupportRequest;
  /** The clone of the support template it works in: made for it, removed with it. */
  readonly supportClone?: string;
  /** Made from a session started outside Dranops: its first session had none of Dranops' settings. */
  readonly adopted?: true;
}

/** What a master groups: a feature's tickets, and the instances working on them. */
export interface Feature {
  readonly name: string;
  readonly tickets: readonly TicketRef[];
  /** Its child instances, by id, in the order they joined. */
  readonly children: readonly string[];
}

export type InstanceAction = 'resume' | 'sleep' | 'archive';

/** The session id to resume: the newest one. */
export function currentSessionId(instance: Instance): string | undefined {
  return instance.sessionIds.at(-1);
}

/**
 * Lifecycle as a pure state machine. Dranops never stops a running session for
 * the user, so putting aside or forgetting one that runs is refused.
 */
export function transition(
  instance: Instance,
  action: InstanceAction,
  context: { readonly running: boolean; readonly now: string },
): Result<Instance> {
  const moved = (state: InstanceState): Result<Instance> =>
    ok({ ...instance, state, lastSeenAt: context.now });
  switch (action) {
    case 'resume':
      if (context.running) return fail('Its session is already running.');
      if (currentSessionId(instance) === undefined) return fail('It has no session to resume.');
      return moved('active');
    case 'sleep':
      if (context.running) return fail('Its session is still running: close it first.');
      if (instance.state === 'sleeping') return fail('It is already sleeping.');
      if (instance.state === 'archived') return fail('It is archived: resume it instead.');
      return moved('sleeping');
    case 'archive':
      if (context.running) return fail('Its session is still running: close it first.');
      if (instance.state === 'archived') return fail('It is already archived.');
      return moved('archived');
  }
}

/** Forgetting removes the instance record; the agent's own files are left alone. */
export function canForget(_instance: Instance, running: boolean): Result<true> {
  return running ? fail('Its session is still running: close it first.') : ok(true);
}

/** Records that the conversation continued under a new session id. */
export function withSession(instance: Instance, sessionId: string, now: string): Instance {
  if (instance.sessionIds.includes(sessionId)) return instance;
  return { ...instance, sessionIds: [...instance.sessionIds, sessionId], lastSeenAt: now };
}
