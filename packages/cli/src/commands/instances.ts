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
  preflight,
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
  type Ticket,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  unwrap,
  updateOrFail,
  UsageError,
  type Context,
  type LaunchPlace,
  type WslAgentFound,
} from '../context.js';
import { loadSettings } from './config.js';

export const INSTANCE_USAGE = [
  'dranops start [--project <p>] [--ticket <ID>] [--prompt <text>] [--agent <a>] [--model <m>]',
  '              [--branch <name> | --no-branch]',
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

/**
 * Changes one instance as it is stored now (another command may have touched it
 * since it was read) and returns the result.
 */
async function change(
  ctx: Context,
  id: string,
  apply: (current: Instance) => Instance,
): Promise<Instance> {
  let changed: Instance | undefined;
  await updateOrFail(ctx.store, instancesSpec, (all) =>
    all.map((i) => {
      if (i.id !== id) return i;
      changed = apply(i);
      return changed;
    }),
  );
  if (!changed) throw new CommandError(`Instance ${short(id)} is gone.`);
  return changed;
}

async function remove(ctx: Context, id: string): Promise<void> {
  await updateOrFail(ctx.store, instancesSpec, (all) => all.filter((i) => i.id !== id));
}

/** The instance after every move of its conversation these facts show. */
function followed(instance: Instance, facts: readonly SessionFacts[], now: string): Instance {
  for (let current = instance; ;) {
    const next = followMoves(current, facts, now);
    if (next === current) return current;
    current = next;
  }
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

/**
 * Puts the repository on the ticket's branch (or the one asked for) before the
 * agent starts, or refuses when git would. Nothing is fetched: the user runs
 * `dranops fetch` when they want origin refreshed.
 */
async function prepareBranch(
  ctx: Context,
  place: { environment: Environment; cwd: string },
  ticket: Ticket | undefined,
  options: { branch?: string | undefined; noBranch: boolean },
): Promise<void> {
  if (options.branch !== undefined && options.noBranch) {
    throw new CommandError('Use either --branch or --no-branch, not both.');
  }
  if (options.noBranch || (ticket === undefined && options.branch === undefined)) return;
  const git = ctx.git(place.environment);
  const state = await git.state(place.cwd);
  if (state === undefined) {
    ctx.io.out(`Warning: git could not read ${place.cwd}: staying on the current branch.`);
    return;
  }
  const result = preflight(
    state,
    {
      ...(ticket ? { code: ticket.ref.id, title: ticket.title } : {}),
      ...(options.branch !== undefined ? { branch: options.branch } : {}),
    },
    ctx.now(),
  );
  if (result.blockers.length > 0) {
    throw new CommandError(
      [...result.blockers, 'Or start on the current branch with --no-branch.'].join('\n'),
    );
  }
  for (const warning of result.warnings) ctx.io.out(`Warning: ${warning}`);
  const { plan } = result;
  // A detached plan is only made for a worktree.
  if (plan.mode === 'stay' || plan.mode === 'detached') return;
  const switched = await git.switchTo(place.cwd, plan);
  if (!switched.ok) throw new CommandError(switched.error);
  ctx.io.out(
    plan.mode === 'create'
      ? `On branch ${plan.name} (created from ${plan.from}).`
      : `On branch ${plan.name}${plan.remoteOnly ? ' (from origin)' : ''}.`,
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
      branch: { type: 'string' },
      'no-branch': { type: 'boolean', default: false },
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
  await prepareBranch(ctx, plan, ticket, {
    branch: values.branch,
    noBranch: values['no-branch'],
  });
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
  await updateOrFail(ctx.store, instancesSpec, (all) => [...all, instance]);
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
  if (!(await folderExists(ctx, instance.environment, instance.cwd))) {
    throw new CommandError(`The folder is gone: ${instance.cwd}`);
  }
  const running = isRunning(instance, facts);
  const resumed = await change(ctx, instance.id, (current) =>
    unwrap(transition(followed(current, facts, ctx.now()), 'resume', { running, now: ctx.now() })),
  );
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
  const running = isRunning(instance, facts);
  const moved = await change(ctx, instance.id, (current) =>
    unwrap(transition(followed(current, facts, ctx.now()), action, { running, now: ctx.now() })),
  );
  ctx.io.out(`Instance ${label(moved)} is now ${moved.state}.`);
}

export async function forgetCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { instance, facts } = await sync(ctx, await chosen(args, ctx, 'forget'));
  unwrap(canForget(instance, isRunning(instance, facts)));
  await remove(ctx, instance.id);
  ctx.io.out(`Forgot instance ${label(instance)}. The agent's own files are untouched.`);
}
