import { parseArgs } from 'node:util';

import {
  canForget,
  currentSessionId,
  findInstance,
  followMoves,
  HOST,
  instancesSpec,
  isRunning,
  onAgentSide,
  planStart,
  toWslUnc,
  projectsSpec,
  ticketPrompt,
  ticketsSpec,
  transition,
  type Environment,
  type Instance,
  type InstanceAction,
  type LaunchRequest,
  type SessionFacts,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  unwrap,
  UsageError,
  type Context,
  type LaunchPlace,
  type WslAgentFound,
} from '../context.js';
import { loadSettings } from './config.js';

export const INSTANCE_USAGE = [
  'dranops start [--project <p>] [--ticket <ID>] [--prompt <text>] [--agent <a>] [--model <m>]',
  'dranops resume <instance|ticket>',
  'dranops sleep <instance|ticket>',
  'dranops archive <instance|ticket>',
  'dranops forget <instance|ticket>',
];

const short = (id: string): string => id.slice(0, 8);

function label(instance: Instance): string {
  const ticket = instance.ticket ? ` (${instance.ticket.id})` : '';
  return `${short(instance.id)}${ticket}`;
}

async function replace(ctx: Context, instance: Instance): Promise<void> {
  const all = await loadOrFail(ctx.store, instancesSpec);
  await ctx.store.save(
    instancesSpec,
    all.map((i) => (i.id === instance.id ? instance : i)),
  );
}

async function remove(ctx: Context, id: string): Promise<void> {
  const all = await loadOrFail(ctx.store, instancesSpec);
  await ctx.store.save(
    instancesSpec,
    all.filter((i) => i.id !== id),
  );
}

/** Facts of an instance's sessions, following the conversation if it moved. */
async function sync(
  ctx: Context,
  instance: Instance,
): Promise<{ instance: Instance; facts: SessionFacts[] }> {
  let current = instance;
  for (;;) {
    const facts = await ctx.agent.snapshot({ include: current.sessionIds });
    const followed = followMoves(current, facts, ctx.now());
    if (followed === current) return { instance: current, facts };
    current = followed;
  }
}

/** Said when the Windows agent CLI works on a WSL project. */
export const UNC_GIT_NOTE =
  "Note: Windows git refuses a repository owned by a Linux user until it is listed in git's safe.directory; the WSL side has no such limit.";

/** Oldest Node.js the hook scripts run on. */
export const MIN_HOOK_NODE = 18;

const otherSide = (projectKey: string | undefined): string =>
  projectKey === undefined
    ? ''
    : ` Or run this project's sessions with the Windows agent CLI: dranops project set ${projectKey} --agent-side windows`;

/** The agent CLI and Node.js of a distribution, or a refusal saying what is missing. */
export function wslTools(
  distro: string,
  found: WslAgentFound | undefined,
  projectKey?: string,
): NonNullable<LaunchPlace['wsl']> {
  if (found === undefined) {
    throw new CommandError(`Could not reach the WSL distribution ${distro}.`);
  }
  if (found.agent === undefined) {
    throw new CommandError(
      `The agent CLI "claude" was not found in ${distro} (looked on the PATH of an interactive bash and where its installers put it). Install it there.${otherSide(projectKey)}`,
    );
  }
  if (found.node === undefined || (found.nodeMajor ?? 0) < MIN_HOOK_NODE) {
    const seen =
      found.node === undefined
        ? 'none found'
        : `found ${found.node}, version ${String(found.nodeMajor ?? '?')}`;
    throw new CommandError(
      `Node.js ${String(MIN_HOOK_NODE)} or later is needed in ${distro} to report session events (${seen}). Install it there.${otherSide(projectKey)}`,
    );
  }
  return { agent: found.agent, node: found.node };
}

/** A folder as the host sees it: WSL folders through their UNC path. */
async function folderExists(ctx: Context, environment: Environment, cwd: string): Promise<boolean> {
  const seen =
    environment.kind === 'wsl' ? toWslUnc({ distro: environment.distro, linuxPath: cwd }) : cwd;
  return (await ctx.existingFolder(seen)) !== undefined;
}

async function launch(
  ctx: Context,
  instance: Instance,
  request: LaunchRequest,
  found?: WslAgentFound,
): Promise<void> {
  const { environment } = instance;
  const wsl =
    environment.kind === 'wsl'
      ? wslTools(environment.distro, found ?? (await ctx.wslAgent(environment.distro)))
      : undefined;
  const result = await ctx.launch(request, {
    cwd: instance.cwd,
    environment,
    instanceId: instance.id,
    ...(wsl ? { wsl } : {}),
  });
  if (!result.ok) throw new CommandError(result.error);
  const resume = `dranops resume ${short(instance.id)}`;
  ctx.io.out(
    result.value === 0
      ? `Session closed. Resume it with: ${resume}`
      : `The agent CLI stopped with exit code ${String(result.value)}. Resume the session with: ${resume}`,
  );
}

export async function startCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      project: { type: 'string' },
      ticket: { type: 'string' },
      prompt: { type: 'string' },
      agent: { type: 'string' },
      model: { type: 'string' },
    },
  });
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const tickets = await loadOrFail(ctx.store, ticketsSpec);
  const plan = unwrap(planStart(values, projects, tickets, { environment: HOST, cwd: ctx.cwd }));
  // A WSL project runs the distribution's agent CLI unless it chose Windows, or
  // the distribution has none.
  const home = projects.find((p) => p.id === plan.projectIds[0]);
  let found: WslAgentFound | undefined;
  let side = home?.agentSide;
  if (plan.environment.kind === 'wsl') {
    const { distro } = plan.environment;
    if (side !== 'windows') found = await ctx.wslAgent(distro);
    side ??= found?.agent !== undefined ? 'wsl' : 'windows';
    if (side === 'wsl') wslTools(distro, found, home?.key);
  }
  const place = onAgentSide(plan, side ?? 'windows');
  if (!(await folderExists(ctx, plan.environment, plan.cwd))) {
    throw new CommandError(`The folder is gone: ${plan.cwd}`);
  }
  const ticket = tickets.find((t) => t.ref.id === plan.ticket?.id);
  const { language } = await loadSettings(ctx);
  const prompt = ticket
    ? ticketPrompt(ticket, {
        language,
        otherFolders: place.extraDirs,
        ...(values.prompt !== undefined ? { request: values.prompt } : {}),
      })
    : values.prompt;
  const now = ctx.now();
  const instance: Instance = {
    id: ctx.newId(),
    projectIds: plan.projectIds,
    ...(plan.ticket ? { ticket: plan.ticket } : {}),
    sessionIds: [ctx.newId()],
    environment: place.environment,
    cwd: place.cwd,
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
  };
  // Saved before launching, so it is listed from the first second.
  const instances = await loadOrFail(ctx.store, instancesSpec);
  await ctx.store.save(instancesSpec, [...instances, instance]);
  ctx.io.out(`Instance ${label(instance)} starting in ${instance.cwd}`);
  if (plan.environment.kind === 'wsl' && place.environment.kind === 'host') {
    ctx.io.out(UNC_GIT_NOTE);
  }
  try {
    const request: LaunchRequest = {
      mode: 'start',
      sessionId: currentSessionId(instance) ?? '',
      ...(place.extraDirs.length > 0 ? { extraDirs: place.extraDirs } : {}),
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(values.agent !== undefined ? { agent: values.agent } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
    };
    await launch(ctx, instance, request, found);
  } catch (error) {
    // Nothing started: leave no instance behind.
    await remove(ctx, instance.id);
    throw error;
  }
}

async function chosen(args: readonly string[], ctx: Context, name: string): Promise<Instance> {
  const { positionals } = parseArgs({ args: [...args], allowPositionals: true, options: {} });
  const [ref] = positionals;
  if (ref === undefined) throw new UsageError(`${name} needs an instance or a ticket id`);
  return unwrap(findInstance(await loadOrFail(ctx.store, instancesSpec), ref));
}

export async function resumeCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { instance, facts } = await sync(ctx, await chosen(args, ctx, 'resume'));
  const resumed = unwrap(
    transition(instance, 'resume', { running: isRunning(instance, facts), now: ctx.now() }),
  );
  if (!(await folderExists(ctx, resumed.environment, resumed.cwd))) {
    throw new CommandError(`The folder is gone: ${resumed.cwd}`);
  }
  await replace(ctx, resumed);
  const sessionId = currentSessionId(resumed) ?? '';
  // A session closed before its first message left nothing to resume.
  const mode = facts.some((f) => f.sessionId === sessionId) ? 'resume' : 'start';
  ctx.io.out(`Instance ${label(resumed)} resuming in ${resumed.cwd}`);
  await launch(ctx, resumed, { mode, sessionId });
}

export async function putAsideCommand(
  action: Exclude<InstanceAction, 'resume'>,
  args: readonly string[],
  ctx: Context,
): Promise<void> {
  const { instance, facts } = await sync(ctx, await chosen(args, ctx, action));
  const moved = unwrap(
    transition(instance, action, { running: isRunning(instance, facts), now: ctx.now() }),
  );
  await replace(ctx, moved);
  ctx.io.out(`Instance ${label(moved)} is now ${moved.state}.`);
}

export async function forgetCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { instance, facts } = await sync(ctx, await chosen(args, ctx, 'forget'));
  unwrap(canForget(instance, isRunning(instance, facts)));
  await remove(ctx, instance.id);
  ctx.io.out(`Forgot instance ${label(instance)}. The agent's own files are untouched.`);
}
