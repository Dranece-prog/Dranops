// A support request: someone asked for help through a channel, and the user
// handles it with an agent at their side. The agent guides the diagnosis and
// proposes commands; the user runs each one in an SSH terminal to a server, or
// in a local shell.

import { parseEnvironment, type Environment } from './environment.js';

export const SUPPORT_CHANNELS = ['chat', 'ticket', 'phone', 'email'] as const;
export type SupportChannel = (typeof SUPPORT_CHANNELS)[number];

export interface SupportRequest {
  /** How the request came in. */
  readonly channel: SupportChannel;
  readonly summary: string;
  /** The request's ticket, in whatever system it came from. */
  readonly ticket?: string;
  /** The environment the request is about, such as production. */
  readonly target: string;
  /** The servers to open an SSH terminal to, as the user's SSH configuration names them. */
  readonly servers: readonly string[];
  /** Where the SSH terminals run: keys and SSH configuration differ between sides. */
  readonly sshSide: Environment;
}

/** A request as a form fills it, before it is checked. */
export interface SupportDraft {
  readonly channel: string;
  readonly summary: string;
  readonly ticket?: string;
  readonly target: string;
  readonly servers: readonly string[];
  /** `host` or `wsl:<distro>`. */
  readonly sshSide: string;
}

export interface SupportProblem {
  readonly field: 'channel' | 'summary' | 'target' | 'sshSide' | 'servers';
  /** For `servers`: the server that is wrong. */
  readonly server?: string;
}

export type SupportCheck =
  | { readonly ok: true; readonly request: SupportRequest }
  | { readonly ok: false; readonly problems: readonly SupportProblem[] };

/**
 * The tools of a support session: it proposes commands, reads what became of
 * them, and writes notes. It never gets the tools of development.
 */
export const SUPPORT_TOOLS = [
  'propose_remote_command',
  'propose_local_command',
  'card_status',
  'read_result',
  'add_note',
  'list_notes',
] as const;

/**
 * A server as `ssh` takes it: a host name or alias, maybe with a user. It is
 * one argument of `ssh`, so it never starts with `-`, which would make it an
 * option, and holds nothing a shell would read.
 */
export function isSshDestination(text: string): boolean {
  return /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(text);
}

const isChannel = (text: string): text is SupportChannel =>
  (SUPPORT_CHANNELS as readonly string[]).includes(text);

export function checkSupportRequest(draft: SupportDraft): SupportCheck {
  const problems: SupportProblem[] = [];
  const channel = draft.channel.trim();
  const summary = draft.summary.trim();
  const target = draft.target.trim();
  const ticket = draft.ticket?.trim() ?? '';
  const sshSide = parseEnvironment(draft.sshSide.trim());
  if (!isChannel(channel)) problems.push({ field: 'channel' });
  if (summary === '') problems.push({ field: 'summary' });
  if (target === '') problems.push({ field: 'target' });
  if (sshSide === undefined) problems.push({ field: 'sshSide' });
  const servers: string[] = [];
  for (const line of draft.servers) {
    const server = line.trim();
    if (server === '') continue;
    if (!isSshDestination(server) || servers.includes(server)) {
      problems.push({ field: 'servers', server });
      continue;
    }
    servers.push(server);
  }
  if (problems.length > 0 || !isChannel(channel) || sshSide === undefined) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    request: {
      channel,
      summary,
      ...(ticket !== '' ? { ticket } : {}),
      target,
      servers,
      sshSide,
    },
  };
}
