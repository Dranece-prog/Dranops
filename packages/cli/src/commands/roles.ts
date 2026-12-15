// The sessions that coordinate: the orchestrator, one per data folder, which
// manages Dranops as a whole, and the masters of features. They read and
// propose; their launch gives them no tool that changes a file.

import { parseArgs } from 'node:util';

import { EFFORT_LEVELS, isEffortLevel } from '@dranops/agent-claude';
import {
  findTicket,
  HOST,
  instancesSpec,
  joinFeature,
  masterPrompt,
  ROLE_AGENTS,
  ticketsSpec,
  workingOn,
  type Instance,
  type LaunchRequest,
  type Ticket,
} from '@dranops/core';

import { CommandError, loadOrFail, updateOrFail, UsageError, type Context } from '../context.js';
import { roleAgents } from './agents.js';
import { loadSettings } from './config.js';
import { checkGivenId, findMaster, resumeInstance, short, startInstance } from './instances.js';

export const ROLE_USAGE = [
  'dranops orchestrator [--model <m>] [--effort <level>] [--id <uuid>]',
  'dranops master start <feature> --ticket <ID>... [--model <m>] [--effort <level>] [--id <uuid>]',
  'dranops master add <master> --ticket <ID>...',
];

/** The orchestrator's folder, in the data directory: neutral, on Windows. */
const ORCHESTRATOR_FOLDER = 'orchestrator';

export function checkEffort(effort: string | undefined): void {
  if (effort !== undefined && !isEffortLevel(effort)) {
    throw new CommandError(`"${effort}" is not an effort level: ${EFFORT_LEVELS.join(', ')}.`);
  }
}

/**
 * Opens the orchestrator: the one not archived, resumed, or a new one. It
 * reaches projects, WSL ones included, only through Dranops' tools.
 */
export async function orchestratorCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      model: { type: 'string' },
      effort: { type: 'string' },
      id: { type: 'string' },
    },
  });
  checkEffort(values.effort);
  const more: Pick<LaunchRequest, 'model' | 'effort'> = {
    ...(values.model !== undefined ? { model: values.model } : {}),
    ...(values.effort !== undefined ? { effort: values.effort } : {}),
  };
  const current = (await loadOrFail(ctx.store, instancesSpec)).find(
    (i) => i.role === 'orchestrator' && i.state !== 'archived',
  );
  if (current) {
    await resumeInstance(ctx, current, more);
    return;
  }
  if (values.id !== undefined) await checkGivenId(ctx, values.id);
  const cwd = await ctx.freeFolder(ORCHESTRATOR_FOLDER);
  const now = ctx.now();
  const instance: Instance = {
    id: values.id ?? ctx.newId(),
    projectIds: [],
    sessionIds: [ctx.newId()],
    environment: HOST,
    cwd,
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
    role: 'orchestrator',
  };
  const agents = await roleAgents(ctx, 'orchestrator');
  ctx.io.out(
    `Orchestrator ${short(instance.id)} starting in ${cwd}: it reads and proposes, and never changes a file.`,
  );
  await startInstance(ctx, instance, {
    mode: 'start',
    sessionId: instance.sessionIds[0] ?? '',
    role: 'orchestrator',
    agent: ROLE_AGENTS.orchestrator,
    ...more,
    ...(agents !== undefined ? { agents } : {}),
  });
}

/** "A, B and C". */
const listed = (items: readonly string[]): string =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

const childCount = (n: number): string => `${String(n)} ${n === 1 ? 'child' : 'children'}`;

/** The tickets named, each known, or a refusal naming the first that is not. */
async function knownTickets(ctx: Context, ids: readonly string[] | undefined): Promise<Ticket[]> {
  if (ids === undefined || ids.length === 0) {
    throw new CommandError('A master groups tickets: give at least one --ticket.');
  }
  const all = await loadOrFail(ctx.store, ticketsSpec);
  return ids.map((id) => {
    const ticket = findTicket(all, id);
    if (!ticket) throw new CommandError(`No ticket ${id.toUpperCase()}.`);
    return ticket;
  });
}

async function masterStart(name: string | undefined, args: readonly string[], ctx: Context) {
  const { values } = parseArgs({
    args: [...args],
    options: {
      ticket: { type: 'string', multiple: true },
      model: { type: 'string' },
      effort: { type: 'string' },
      id: { type: 'string' },
    },
  });
  if (name === undefined || name.trim() === '') throw new CommandError('Give the feature a name.');
  const feature = name.trim();
  checkEffort(values.effort);
  const tickets = await knownTickets(ctx, values.ticket);
  if (values.id !== undefined) await checkGivenId(ctx, values.id);
  const id = values.id ?? ctx.newId();
  const refs = tickets.map((t) => t.ref);
  const children = workingOn(await loadOrFail(ctx.store, instancesSpec), refs);
  const cwd = await ctx.freeFolder(id.slice(0, 8));
  const now = ctx.now();
  const instance: Instance = {
    id,
    projectIds: [],
    sessionIds: [ctx.newId()],
    environment: HOST,
    cwd,
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
    role: 'master',
    feature: { name: feature, tickets: refs, children: children.map((c) => c.id) },
  };
  const { language } = await loadSettings(ctx);
  const agents = await roleAgents(ctx, 'master');
  ctx.io.out(
    `Master ${short(id)} of "${feature}" starting in ${cwd}, over ${listed(refs.map((r) => r.id))}; ${childCount(children.length)}. It reads and proposes, and never changes a file.`,
  );
  await startInstance(ctx, instance, {
    mode: 'start',
    sessionId: instance.sessionIds[0] ?? '',
    role: 'master',
    agent: ROLE_AGENTS.master,
    ...(values.model !== undefined ? { model: values.model } : {}),
    ...(values.effort !== undefined ? { effort: values.effort } : {}),
    ...(agents !== undefined ? { agents } : {}),
    prompt: masterPrompt(
      feature,
      tickets.map((t) => ({ id: t.ref.id, title: t.title })),
      language,
    ),
  });
}

async function masterAdd(ref: string | undefined, args: readonly string[], ctx: Context) {
  const { values } = parseArgs({
    args: [...args],
    options: { ticket: { type: 'string', multiple: true } },
  });
  if (ref === undefined) throw new UsageError('master add needs a master');
  const master = await findMaster(ctx, ref);
  const refs = (await knownTickets(ctx, values.ticket)).map((t) => t.ref);
  let after: Instance = master;
  await updateOrFail(ctx.store, instancesSpec, (all) => {
    const children = workingOn(all, refs);
    return all.map((i) => {
      if (i.id !== master.id) return i;
      after = joinFeature(i, { tickets: refs, children });
      return after;
    });
  });
  const feature = after.feature;
  ctx.io.out(
    `Master ${short(after.id)} now groups ${listed((feature?.tickets ?? []).map((t) => t.id))}; ${childCount(feature?.children.length ?? 0)}.`,
  );
}

export async function masterCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [sub, first, ...rest] = args;
  switch (sub) {
    case 'start':
      return masterStart(
        first?.startsWith('--') === true ? undefined : first,
        first?.startsWith('--') === true ? [first, ...rest] : rest,
        ctx,
      );
    case 'add':
      return masterAdd(first, rest, ctx);
    default:
      throw new UsageError(`unknown master command "${sub ?? ''}"`);
  }
}
