// Support sessions: the user handles a support request with an agent at their
// side. The agent proposes commands; the user runs each one. Its launch gives
// it no tool that changes a file, and of Dranops' tools the support ones only.

import { parseArgs } from 'node:util';

import {
  checkSupportRequest,
  HOST,
  ROLE_AGENTS,
  SUPPORT_CHANNELS,
  supportPrompt,
  type Instance,
  type SupportProblem,
} from '@dranops/core';

import { CommandError, UsageError, type Context } from '../context.js';
import { roleAgents } from './agents.js';
import { loadSettings } from './config.js';
import { checkGivenId, short, startInstance } from './instances.js';
import { checkEffort } from './roles.js';
import { newSupportClone } from './support-clone.js';

export const SUPPORT_USAGE = [
  'dranops support start --channel <chat|ticket|phone|email> --summary <text> --target <environment> [--ticket <id>] [--server <ssh destination>]... [--ssh-side host|wsl:<distro>] [--model <m>] [--effort <level>] [--id <uuid>]',
];

function problemText(problem: SupportProblem): string {
  switch (problem.field) {
    case 'channel':
      return `The channel is one of ${SUPPORT_CHANNELS.join(', ')}.`;
    case 'summary':
      return 'Say what the request is about with --summary.';
    case 'target':
      return 'Say which environment the request is about with --target, such as production.';
    case 'sshSide':
      return 'The SSH side is host or wsl:<distro>.';
    case 'servers':
      return `"${problem.server ?? ''}" is not a server ssh takes: a host name or alias, maybe with a user, such as deploy@app-1.`;
  }
}

async function supportStart(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      channel: { type: 'string' },
      summary: { type: 'string' },
      ticket: { type: 'string' },
      target: { type: 'string' },
      server: { type: 'string', multiple: true },
      'ssh-side': { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      id: { type: 'string' },
    },
  });
  checkEffort(values.effort);
  const checked = checkSupportRequest({
    channel: values.channel ?? '',
    summary: values.summary ?? '',
    ...(values.ticket !== undefined ? { ticket: values.ticket } : {}),
    target: values.target ?? '',
    servers: values.server ?? [],
    sshSide: values['ssh-side'] ?? 'host',
  });
  if (!checked.ok) throw new CommandError(checked.problems.map(problemText).join(' '));
  const request = checked.request;
  if (values.id !== undefined) await checkGivenId(ctx, values.id);
  const id = values.id ?? ctx.newId();
  // A clone of the support template when one is set; an empty folder otherwise.
  const clone = await newSupportClone(ctx, id);
  const cwd = clone?.path ?? (await ctx.freeFolder(id.slice(0, 8)));
  const now = ctx.now();
  const instance: Instance = {
    id,
    projectIds: [],
    sessionIds: [ctx.newId()],
    environment: clone?.environment ?? HOST,
    cwd,
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
    role: 'support',
    support: request,
    ...(clone !== undefined ? { supportClone: clone.path } : {}),
  };
  const { language } = await loadSettings(ctx);
  const agents = await roleAgents(ctx, 'support');
  ctx.io.out(
    `Support ${short(id)} starting in ${cwd}, for "${request.summary}" on ${request.target}: it proposes commands, and never runs one.`,
  );
  try {
    await startInstance(ctx, instance, {
      mode: 'start',
      sessionId: instance.sessionIds[0] ?? '',
      role: 'support',
      agent: ROLE_AGENTS.support,
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(values.effort !== undefined ? { effort: values.effort } : {}),
      ...(agents !== undefined ? { agents } : {}),
      prompt: supportPrompt(request, language),
    });
  } catch (error) {
    // A session that could not start leaves no clone behind.
    if (clone !== undefined) await ctx.git(clone.environment).removeClone(clone.path);
    throw error;
  }
}

export async function supportCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'start':
      return supportStart(rest, ctx);
    default:
      throw new UsageError(`unknown support command "${sub ?? ''}"`);
  }
}
