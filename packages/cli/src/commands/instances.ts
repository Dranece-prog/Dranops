import { parseArgs } from 'node:util';

import { EFFORT_LEVELS, isEffortLevel } from '@dranops/agent-claude';

import {
  branchSuggestions,
  canForget,
  currentSessionId,
  findInstance,
  followMoves,
  formatEnvironment,
  hookVerification,
  HOST,
  instancesSpec,
  workflowsSpec,
  humanEditing,
  isJobScope,
  isRunning,
  JOB_SCOPES,
  joinFeature,
  mainFolderHolder,
  onAgentSide,
  planStart,
  preflight,
  pullsSpec,
  toWslUnc,
  projectsSpec,
  readsOnly,
  ROLE_AGENTS,
  ticketPrompt,
  ticketsSpec,
  transition,
  verificationNote,
  verifiedSpec,
  worktreeRefusal,
  underRoot,
  worktreeSegments,
  type BranchPlan,
  type Environment,
  type Instance,
  type InstanceAction,
  type InstanceFolder,
  type JobScope,
  type LaunchRequest,
  type Project,
  type SessionFacts,
  type StartPlan,
  type Ticket,
  type WorktreePlan,
  HOOKS_NODE_MAJOR,
} from '@dranops/core';

import {
  CommandError,
  ForceNeeded,
  loadOrFail,
  unwrap,
  updateOrFail,
  UsageError,
  type Context,
  type LaunchPlace,
  type WslAgentFound,
} from '../context.js';
import { definedAgentNames, roleAgents, sessionAgent, unseenAgents } from './agents.js';
import { allTemplates, findTemplate, runWorkflow, workflowFor } from './workflow.js';
import { loadSettings } from './config.js';
import { removeSupportClone, restoreSupportClone } from './support-clone.js';
import { runsElsewhere } from './adopt.js';

export const INSTANCE_USAGE = [
  'dranops start [--workflow <template> [--mode <step>=auto|human]... [--step-model <step>=<model>]...] [--project <p>] [--ticket <ID>] [--prompt <text>] [--agent <a>] [--model <m>]',
  '              [--branch <name> | --no-branch] [--id <uuid>] [--scope <scope>] [--effort <level>]',
  '              [--no-manager] [--free] [--master <master>]',
  '              [--add-project <p>]... [--without-project <p>]... [--dry-run [--json]]',
  'dranops resume <instance|ticket>',
  'dranops sleep <instance|ticket>',
  'dranops archive <instance|ticket> [--force]',
  'dranops forget <instance|ticket> [--force]',
];

export const short = (id: string): string => id.slice(0, 8);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function label(instance: Instance): string {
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

/** Said with it: seen with the agent CLI on Windows, see docs/validation/v3.md. */
export const UNC_WRITE_NOTE =
  'Note: the Windows agent CLI treats files inside a distribution as sensitive and does not change them unless you approve each change; the agent CLI of the distribution has no such limit.';

/** Oldest Node.js the hook scripts run on. */
export const MIN_HOOK_NODE = HOOKS_NODE_MAJOR;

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
export async function folderExists(
  ctx: Context,
  environment: Environment,
  cwd: string,
): Promise<boolean> {
  const seen =
    environment.kind === 'wsl' ? toWslUnc({ distro: environment.distro, linuxPath: cwd }) : cwd;
  return (await ctx.existingFolder(seen)) !== undefined;
}

/** Runs the agent CLI for an instance until it ends; its exit code. */
export async function launchAgent(
  ctx: Context,
  instance: Instance,
  request: LaunchRequest,
  options: { readonly found?: WslAgentFound | undefined; readonly stop?: AbortSignal } = {},
): Promise<number> {
  const { environment } = instance;
  const wsl =
    environment.kind === 'wsl'
      ? wslTools(environment.distro, options.found ?? (await ctx.wslAgent(environment.distro)))
      : undefined;
  const result = await ctx.launch(request, {
    cwd: instance.cwd,
    environment,
    instanceId: instance.id,
    ...(wsl ? { wsl } : {}),
    ...(options.stop !== undefined ? { stop: options.stop } : {}),
  });
  if (!result.ok) throw new CommandError(result.error);
  return result.value;
}

async function launch(
  ctx: Context,
  instance: Instance,
  request: LaunchRequest,
  found?: WslAgentFound,
): Promise<void> {
  const code = await launchAgent(ctx, instance, request, { found });
  const result = { value: code };
  const resume = `dranops resume ${short(instance.id)}`;
  ctx.io.out(
    result.value === 0
      ? `Session closed. Resume it with: ${resume}`
      : `The agent CLI stopped with exit code ${String(result.value)}. Resume the session with: ${resume}`,
  );
}

/** One project of a start: where its work goes and what git is asked to do there. */
interface PreparedFolder {
  readonly project: Project;
  readonly worktree: boolean;
  /** The project folder, or the worktree to create. */
  readonly path: string;
  readonly plan: BranchPlan;
  /** The branch the project folder is on when nothing changes it. */
  readonly current?: string;
  /** The instance already working in the project folder. */
  readonly holder?: Instance;
  /** The ticket's branches worth joining: not merged, no pull request closed unmerged. */
  readonly suggestions?: readonly string[];
}

/** A path under a worktree root, with the root's own separator. */

/**
 * The instance still on a ticket, to resume rather than start again. The
 * ticket id names it when no other instance, even archived, had the ticket.
 */
function resumeHint(ticket: Ticket, instances: readonly Instance[]): string | undefined {
  const id = ticket.ref.id;
  const onTicket = instances.filter((i) => i.ticket?.id === id);
  const current = onTicket.filter((i) => i.state !== 'archived');
  const [only] = current;
  if (only === undefined || current.length > 1) return undefined;
  const ref = onTicket.length === 1 ? id : short(only.id);
  return `Instance ${short(only.id)} already works on ${id}: continue it with dranops resume ${ref}.`;
}

/**
 * Decides, for every project of a start, whether the instance works in the
 * project folder or in a new worktree (when another instance already works
 * there), and on which branch. Only reads: refusals come before any change.
 * Nothing is fetched: `dranops fetch` refreshes origin on request.
 */
async function prepareFolders(
  ctx: Context,
  projects: readonly Project[],
  instanceId: string,
  ticket: Ticket | undefined,
  options: { branch?: string | undefined; noBranch: boolean; readOnly: boolean },
): Promise<{ prepared: PreparedFolder[]; blockers: string[]; warnings: string[] }> {
  if (options.branch !== undefined && options.noBranch) {
    throw new CommandError('Use either --branch or --no-branch, not both.');
  }
  const instances = await loadOrFail(ctx.store, instancesSpec);
  // A pull request closed unmerged left its branch behind: it is not a branch to join.
  const pulls = ticket ? await loadOrFail(ctx.store, pullsSpec) : [];
  const prepared: PreparedFolder[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  const stay = { mode: 'stay' } as const;
  for (const project of projects) {
    const holder = mainFolderHolder(project, instances);
    const inProjectFolder = { project, worktree: false, path: project.path, plan: stay };
    if (options.noBranch) {
      if (holder) warnings.push(`instance ${short(holder.id)} also works in ${project.path}.`);
      prepared.push(inProjectFolder);
      continue;
    }
    const inWorktree = holder !== undefined;
    if (!inWorktree && ticket === undefined && options.branch === undefined) {
      prepared.push(inProjectFolder);
      continue;
    }
    const state = await ctx.git(project.environment).state(project.path);
    if (state === undefined) {
      if (inWorktree) {
        throw new CommandError(
          `git could not read ${project.path}: no worktree can be made, and instance ${short(holder.id)} works there.\nStart with --no-branch to work in the project folder as well.`,
        );
      }
      warnings.push(`git could not read ${project.path}: staying on the current branch.`);
      prepared.push(inProjectFolder);
      continue;
    }
    const exclude = pulls
      .filter((p) => p.projectId === project.id && p.state === 'closed')
      .map((p) => p.branch);
    // GitHub names the branch it makes for an issue after its number.
    const issuePrefix = project.github && `https://github.com/${project.github.repo}/issues/`;
    const issueTail =
      ticket?.ref.source === 'github' && issuePrefix && ticket.url?.startsWith(issuePrefix)
        ? ticket.url.slice(issuePrefix.length)
        : undefined;
    const issueNumber = issueTail !== undefined && /^\d+$/.test(issueTail) ? issueTail : undefined;
    const result = preflight(
      state,
      {
        ...(ticket ? { code: ticket.ref.id, title: ticket.title } : {}),
        ...(issueNumber !== undefined ? { issueNumber } : {}),
        ...(options.branch !== undefined ? { branch: options.branch } : {}),
        worktree: inWorktree,
        readOnly: options.readOnly,
        exclude,
      },
      ctx.now(),
    );
    const suggestions = ticket
      ? branchSuggestions(ticket.ref.id, state, exclude, issueNumber).map((b) => b.name)
      : [];
    const prefix = projects.length > 1 ? `${project.key}: ` : '';
    blockers.push(...result.blockers.map((b) => prefix + b));
    warnings.push(...result.warnings.map((w) => prefix + w));
    let path = project.path;
    // A branch held elsewhere, read on no branch: never by moving the project folder.
    const ownFolder = inWorktree || result.plan.mode === 'detached';
    if (ownFolder) {
      const root = await ctx.worktreeRoot(project.environment);
      if (root === undefined) {
        throw new CommandError(`Could not find where to put worktrees for ${project.key}.`);
      }
      path = underRoot(root, worktreeSegments(project.key, instanceId));
    }
    prepared.push({
      project,
      worktree: ownFolder,
      path,
      plan: result.plan,
      ...(state.current !== undefined ? { current: state.current } : {}),
      ...(holder ? { holder } : {}),
      suggestions,
    });
  }
  if (blockers.length > 0) {
    const hint = ticket ? resumeHint(ticket, instances) : undefined;
    if (hint !== undefined) blockers.push(hint);
    blockers.push('Or start on the current branch with --no-branch.');
  }
  return { prepared, blockers, warnings };
}

/** What a dry run prints with --json: everything a launch card shows. */
export interface StartPreview {
  readonly environment: string;
  readonly scope: JobScope;
  readonly projects: readonly {
    readonly key: string;
    readonly path: string;
    readonly worktree: boolean;
    readonly plan: BranchPlan;
    readonly current?: string;
    readonly suggestions: readonly string[];
  }[];
  /** Projects on another side: another instance each. */
  readonly leftOut: readonly string[];
  /** A stopped distribution is not started to look: the start reads it. */
  readonly stopped?: string;
  readonly warnings: readonly string[];
  readonly blockers: readonly string[];
  /** The agent the session would run as. */
  readonly agent?: string;
}

const branchOf = (plan: BranchPlan): string | undefined =>
  plan.mode === 'create' || plan.mode === 'join' ? plan.name : undefined;

function describeBranch(plan: BranchPlan): string {
  switch (plan.mode) {
    case 'create':
      return `on branch ${plan.name} (created from ${plan.from})`;
    case 'join':
      return `on branch ${plan.name}${plan.remoteOnly ? ' (from origin)' : ''}`;
    case 'detached':
      return `on no branch, at ${plan.from}`;
    case 'stay':
      return '';
  }
}

/** Removes worktrees just made for a start that did not happen; they hold nothing yet. */
async function dropWorktrees(ctx: Context, made: readonly PreparedFolder[]): Promise<void> {
  for (const { project, path } of made) {
    await ctx.git(project.environment).removeWorktree(project.path, path, true);
  }
}

/** Does what `prepareFolders` decided; on a failure, the worktrees made so far are removed. */
async function applyFolders(
  ctx: Context,
  prepared: readonly PreparedFolder[],
): Promise<{ folders: InstanceFolder[]; made: PreparedFolder[] }> {
  const folders: InstanceFolder[] = [];
  const made: PreparedFolder[] = [];
  try {
    for (const p of prepared) {
      const git = ctx.git(p.project.environment);
      const { plan } = p;
      if (p.worktree && plan.mode !== 'stay') {
        unwrap(await git.addWorktree(p.project.path, p.path, plan));
        made.push(p);
        const holder = p.holder
          ? `: instance ${short(p.holder.id)} works in ${p.project.path}`
          : '';
        ctx.io.out(`Worktree ${p.path} ${describeBranch(plan)}${holder}.`);
      } else if (plan.mode === 'create' || plan.mode === 'join') {
        unwrap(await git.switchTo(p.path, plan));
        ctx.io.out(
          `On branch ${plan.name}${plan.mode === 'create' ? ` (created from ${plan.from})` : plan.remoteOnly ? ' (from origin)' : ''}.`,
        );
      }
      const branch = branchOf(plan) ?? (p.worktree ? undefined : p.current);
      folders.push({
        projectId: p.project.id,
        path: p.path,
        worktree: p.worktree,
        ...(branch !== undefined ? { branch } : {}),
      });
    }
  } catch (error) {
    await dropWorktrees(ctx, made);
    throw error;
  }
  return { folders, made };
}

/**
 * Says when the agent CLI is not the version the hooks were verified with. The
 * version is only looked up once something was verified on that side.
 */
async function updateNote(
  ctx: Context,
  environment: Environment,
  wslAgent: string | undefined,
): Promise<void> {
  const records = await loadOrFail(ctx.store, verifiedSpec);
  const side = formatEnvironment(environment);
  if (hookVerification(side, '0', records).state === 'never') return;
  const agent = await ctx.tools.agent(environment, wslAgent);
  const note = verificationNote(side, agent?.version, records);
  if (note !== undefined) ctx.io.out(note);
}

/** An instance by its reference, which must be a master. */
export async function findMaster(ctx: Context, ref: string): Promise<Instance> {
  const instance = unwrap(findInstance(await loadOrFail(ctx.store, instancesSpec), ref));
  if (instance.role !== 'master') {
    throw new CommandError(`Instance ${label(instance)} is not a master.`);
  }
  return instance;
}

/** The desktop app names the instance it starts, to find it again in its terminal. */
export async function checkGivenId(ctx: Context, id: string): Promise<void> {
  if (!UUID.test(id)) throw new CommandError(`"${id}" is not an instance id (a UUID).`);
  const taken = (await loadOrFail(ctx.store, instancesSpec)).some((i) => i.id === id);
  if (taken) throw new CommandError(`An instance with the id ${id} already exists.`);
}

/** Records a new instance, then runs its session; nothing is left behind if it cannot start. */
export async function startInstance(
  ctx: Context,
  instance: Instance,
  request: LaunchRequest,
): Promise<void> {
  await updateOrFail(ctx.store, instancesSpec, (all) => [...all, instance]);
  try {
    await launch(ctx, instance, request);
  } catch (error) {
    await remove(ctx, instance.id);
    throw error;
  }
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
      'no-manager': { type: 'boolean', default: false },
      free: { type: 'boolean', default: false },
      id: { type: 'string' },
      scope: { type: 'string', default: 'full' },
      effort: { type: 'string' },
      'add-project': { type: 'string', multiple: true },
      'without-project': { type: 'string', multiple: true },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      workflow: { type: 'string' },
      mode: { type: 'string', multiple: true },
      'step-model': { type: 'string', multiple: true },
      master: { type: 'string' },
    },
  });
  const scope = values.scope;
  if (!isJobScope(scope)) {
    throw new CommandError(`"${scope}" is not a job scope: ${JOB_SCOPES.join(', ')}.`);
  }
  // A workflow is checked before anything is made: its template, modes and models.
  const template =
    values.workflow === undefined
      ? undefined
      : unwrap(findTemplate(await allTemplates(ctx), values.workflow));
  if (template !== undefined) {
    if (values.ticket === undefined) {
      throw new CommandError('A workflow runs on a ticket: give --ticket.');
    }
    workflowFor(template, {
      instanceId: 'check',
      scope,
      modes: values.mode,
      models: values['step-model'],
      now: ctx.now(),
    });
  } else if (values.mode !== undefined || values['step-model'] !== undefined) {
    throw new UsageError('--mode and --step-model go with --workflow');
  }
  if (values.effort !== undefined && !isEffortLevel(values.effort)) {
    throw new CommandError(
      `"${values.effort}" is not an effort level: ${EFFORT_LEVELS.join(', ')}.`,
    );
  }
  if (values.json && !values['dry-run']) throw new UsageError('--json goes with --dry-run');
  if (values.id !== undefined) await checkGivenId(ctx, values.id);
  // The master the new instance works for, as its child.
  const master = values.master !== undefined ? await findMaster(ctx, values.master) : undefined;
  const free = values.free;
  if (
    free &&
    (values.project !== undefined || values.ticket !== undefined || values['add-project'])
  ) {
    throw new CommandError(
      '--free starts without a project or a ticket: leave out --project, --ticket and --add-project.',
    );
  }
  // A free session gets a neutral folder of its own, named after the instance.
  const freeId = free && !values['dry-run'] ? (values.id ?? ctx.newId()) : undefined;
  const freeFolder = freeId !== undefined ? await ctx.freeFolder(freeId.slice(0, 8)) : undefined;
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const tickets = await loadOrFail(ctx.store, ticketsSpec);
  const plan = unwrap(
    planStart(
      {
        ...(values.project !== undefined ? { project: values.project } : {}),
        ...(values.ticket !== undefined ? { ticket: values.ticket } : {}),
        ...(values['add-project'] ? { add: values['add-project'] } : {}),
        ...(values['without-project'] ? { without: values['without-project'] } : {}),
      },
      projects,
      tickets,
      { environment: HOST, cwd: freeFolder ?? ctx.cwd },
    ),
  );
  const ticket = tickets.find((t) => t.ref.id === plan.ticket?.id);
  const asksWorkflow = template !== undefined;
  const options = {
    branch: values.branch,
    noBranch: values['no-branch'],
    readOnly: readsOnly(scope),
  };
  const inPlan = plan.projectIds
    .map((id) => projects.find((p) => p.id === id))
    .filter((p): p is Project => p !== undefined);
  if (inPlan.length === 0 && options.branch !== undefined) {
    throw new CommandError('--branch needs a project: give --project or --ticket.');
  }
  const agentChoice = (side: Environment) =>
    sessionAgent(ctx, {
      asked: values.agent,
      declined: values['no-manager'],
      onTicket: ticket !== undefined,
      fullJob: scope === 'full',
      side,
      project: inPlan[0],
    });
  if (values['dry-run']) {
    // The side is settled by the start; the preview takes the project's. A
    // stopped distribution is not started to read its agents.
    const side = inPlan[0]?.agentSide === 'windows' ? HOST : plan.environment;
    const asleep =
      plan.environment.kind === 'wsl' &&
      !(await ctx.runningDistros()).includes(plan.environment.distro);
    const agent = asleep ? values.agent : await agentChoice(side);
    const notes =
      template !== undefined && plan.environment.kind === 'wsl' && side.kind === 'host'
        ? [`${WINDOWS_ON_WSL} Its editing steps wait for you.`]
        : [];
    await previewStart(ctx, {
      plan,
      inPlan,
      ticket,
      options,
      scope,
      json: values.json,
      agent,
      notes,
    });
    return;
  }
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
  if (!(await folderExists(ctx, plan.environment, plan.cwd))) {
    throw new CommandError(`The folder is gone: ${plan.cwd}`);
  }
  for (const key of plan.leftOut ?? []) {
    ctx.io.out(
      `Warning: ${key} is not on the side this session runs on and is left out: start another instance with --ticket ${ticket?.ref.id ?? ''} --project ${key}.`,
    );
  }
  const instanceId = freeId ?? values.id ?? ctx.newId();
  const { prepared, blockers, warnings } = await prepareFolders(
    ctx,
    inPlan,
    instanceId,
    ticket,
    options,
  );
  if (blockers.length > 0) throw new CommandError(blockers.join('\n'));
  for (const warning of warnings) ctx.io.out(`Warning: ${warning}`);
  const { folders, made } = await applyFolders(ctx, prepared);
  const [main, ...others] = folders;
  const place = onAgentSide(
    main ? { ...plan, cwd: main.path, extraDirs: others.map((f) => f.path) } : plan,
    side ?? 'windows',
  );
  const now = ctx.now();
  const instance: Instance = {
    id: instanceId,
    projectIds: plan.projectIds,
    ...(plan.ticket ? { ticket: plan.ticket } : {}),
    sessionIds: [ctx.newId()],
    environment: place.environment,
    cwd: place.cwd,
    ...(folders.length > 0 ? { folders } : {}),
    state: 'active',
    createdAt: now,
    lastSeenAt: now,
  };
  try {
    // Saved before launching, so it is listed from the first second. Another start
    // may have taken a project folder since it was checked.
    await updateOrFail(ctx.store, instancesSpec, (all) => {
      for (const p of prepared) {
        const holder =
          p.worktree || options.noBranch ? undefined : mainFolderHolder(p.project, all);
        if (holder) {
          throw new CommandError(
            `Instance ${short(holder.id)} has just started in ${p.project.path}: start again to get a worktree.`,
          );
        }
      }
      const joined = all.map((i) =>
        i.id === master?.id ? joinFeature(i, { children: [instance] }) : i,
      );
      return [...joined, instance];
    });
  } catch (error) {
    await dropWorktrees(ctx, made);
    throw error;
  }
  const { language } = await loadSettings(ctx);
  const prompt = ticket
    ? ticketPrompt(ticket, {
        language,
        scope,
        otherFolders: place.extraDirs,
        ...(values.prompt !== undefined ? { request: values.prompt } : {}),
        // Each step of a workflow says what to do.
        ask: !asksWorkflow,
      })
    : values.prompt;
  ctx.io.out(`Instance ${label(instance)} starting in ${instance.cwd}`);
  const agent = await agentChoice(place.environment);
  if (agent !== undefined && values.agent === undefined) {
    ctx.io.out(
      `Runs as the agent ${agent}, which delegates to the specialised agents (--no-manager starts without it).`,
    );
  }
  const agents = await unseenAgents(ctx, prepared);
  await updateNote(ctx, place.environment, found?.agent);
  if (plan.environment.kind === 'wsl' && place.environment.kind === 'host') {
    ctx.io.out(UNC_GIT_NOTE);
    ctx.io.out(UNC_WRITE_NOTE);
  }
  if (template !== undefined) {
    let workflow = workflowFor(template, {
      instanceId: instance.id,
      scope,
      agents: await definedAgentNames(ctx, place.environment, inPlan),
      modes: values.mode,
      models: values['step-model'],
      effort: values.effort,
      now: ctx.now(),
    });
    if (plan.environment.kind === 'wsl' && side === 'windows') {
      const human = humanEditing(workflow, WINDOWS_ON_WSL, ctx.now());
      workflow = human.workflow;
      if (human.changed.length > 0) {
        ctx.io.out(
          `Warning: the Windows agent CLI asks before it changes a file inside WSL, so ${human.changed.join(', ')} ${human.changed.length > 1 ? 'wait' : 'waits'} for you.`,
        );
      }
    }
    try {
      await updateOrFail(ctx.store, workflowsSpec, (all) => [...all, workflow]);
      await runWorkflow(
        ctx,
        instance.id,
        {
          ...(place.extraDirs.length > 0 ? { extraDirs: place.extraDirs } : {}),
          ...(agents !== undefined ? { agents } : {}),
        },
        {
          ...(prompt !== undefined ? { ticketPrompt: prompt } : {}),
          ...(agent !== undefined ? { agent } : {}),
          ...(found !== undefined ? { found } : {}),
        },
      );
    } catch (error) {
      // The first step never started: leave nothing behind.
      const started = (await loadOrFail(ctx.store, workflowsSpec)).some(
        (w) =>
          w.instanceId === instance.id && w.steps.some((s) => s.runs > 0 && s.state !== 'running'),
      );
      if (started) throw error;
      await updateOrFail(ctx.store, workflowsSpec, (all) =>
        all.filter((w) => w.instanceId !== instance.id),
      );
      await remove(ctx, instance.id);
      await dropWorktrees(ctx, made);
      throw error;
    }
    return;
  }
  try {
    const request: LaunchRequest = {
      mode: 'start',
      sessionId: currentSessionId(instance) ?? '',
      ...(place.extraDirs.length > 0 ? { extraDirs: place.extraDirs } : {}),
      ...(values.model !== undefined ? { model: values.model } : {}),
      ...(agent !== undefined ? { agent } : {}),
      ...(agents !== undefined ? { agents } : {}),
      ...(values.effort !== undefined ? { effort: values.effort } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
    };
    await launch(ctx, instance, request, found);
  } catch (error) {
    // Nothing started: leave no instance and no fresh worktree behind.
    await remove(ctx, instance.id);
    await dropWorktrees(ctx, made);
    throw error;
  }
}

const WINDOWS_ON_WSL = 'The Windows agent CLI asks before it changes a file inside WSL.';

/**
 * Says what a start would do, changing nothing: the folders, branches and
 * worktrees, with the preflight's warnings and refusals. A stopped WSL
 * distribution is not started to look.
 */
async function previewStart(
  ctx: Context,
  input: {
    plan: StartPlan;
    inPlan: readonly Project[];
    ticket: Ticket | undefined;
    options: { branch?: string | undefined; noBranch: boolean; readOnly: boolean };
    scope: JobScope;
    json: boolean;
    agent: string | undefined;
    /** Warnings of the start beyond its folders. */
    notes?: readonly string[];
  },
): Promise<void> {
  const { plan, inPlan, ticket, options, scope } = input;
  const environment = plan.environment;
  const stopped =
    environment.kind === 'wsl' && !(await ctx.runningDistros()).includes(environment.distro)
      ? environment.distro
      : undefined;
  const { prepared, blockers, warnings } =
    stopped === undefined
      ? await prepareFolders(ctx, inPlan, 'preview', ticket, options)
      : { prepared: [], blockers: [], warnings: [] };
  const preview: StartPreview = {
    environment: formatEnvironment(environment),
    scope,
    projects: prepared.map((p) => ({
      key: p.project.key,
      // A worktree is named after the instance, not made yet: its parent folder.
      path: p.worktree ? p.path.replace(/[\\/][^\\/]*$/, '') : p.path,
      worktree: p.worktree,
      plan: p.plan,
      ...(p.current !== undefined ? { current: p.current } : {}),
      suggestions: p.suggestions ?? [],
    })),
    leftOut: plan.leftOut ?? [],
    ...(stopped !== undefined ? { stopped } : {}),
    ...(input.agent !== undefined ? { agent: input.agent } : {}),
    warnings: [...warnings, ...(input.notes ?? [])],
    blockers,
  };
  if (input.json) {
    ctx.io.out(JSON.stringify(preview, null, 2));
    return;
  }
  if (stopped !== undefined) {
    ctx.io.out(`${stopped} is stopped: its branches are read when the session starts it.`);
  }
  for (const p of preview.projects) {
    const where = p.worktree ? `a new worktree in ${p.path}` : p.path;
    const branch =
      p.plan.mode === 'stay'
        ? p.current !== undefined
          ? `on branch ${p.current}, as it is`
          : 'as it is'
        : describeBranch(p.plan);
    ctx.io.out(`${p.key}: ${where} ${branch}`);
  }
  for (const key of preview.leftOut) {
    ctx.io.out(`${key}: on another side, another instance.`);
  }
  if (preview.agent !== undefined) ctx.io.out(`Runs as the agent ${preview.agent}.`);
  for (const warning of warnings) ctx.io.out(`Warning: ${warning}`);
  if (blockers.length > 0) throw new CommandError(blockers.join('\n'));
}

export async function chosen(
  args: readonly string[],
  ctx: Context,
  name: string,
): Promise<{ instance: Instance; force: boolean }> {
  const withForce = name === 'archive' || name === 'forget';
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: withForce ? { force: { type: 'boolean', default: false } } : {},
  });
  const [ref] = positionals;
  if (ref === undefined) throw new UsageError(`${name} needs an instance or a ticket id`);
  const instance = unwrap(findInstance(await loadOrFail(ctx.store, instancesSpec), ref));
  return { instance, force: values.force === true };
}

/** The worktrees of an instance, with the project they belong to. */
async function worktreesOf(
  ctx: Context,
  instance: Instance,
): Promise<{ project: Project; folder: InstanceFolder }[]> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const found: { project: Project; folder: InstanceFolder }[] = [];
  for (const folder of instance.folders ?? []) {
    const project = projects.find((p) => p.id === folder.projectId);
    if (!folder.worktree) continue;
    if (!project) {
      ctx.io.out(
        `Warning: the project of the worktree ${folder.path} is gone: the worktree is left as it is.`,
      );
      continue;
    }
    found.push({ project, folder });
  }
  return found;
}

/**
 * Removes the worktrees of an instance put away for good. One holding
 * uncommitted changes stops everything, unless forced: they would be lost.
 * Their branches stay.
 */
async function removeWorktrees(ctx: Context, instance: Instance, force: boolean): Promise<void> {
  const present: { project: Project; folder: InstanceFolder; changes: string[] }[] = [];
  for (const { project, folder } of await worktreesOf(ctx, instance)) {
    const changes = await ctx.git(project.environment).worktreeChanges(folder.path);
    if (changes !== undefined) present.push({ project, folder, changes });
  }
  const refusal = worktreeRefusal(
    present.map((p) => ({ path: p.folder.path, changes: p.changes })),
  );
  if (refusal !== undefined && !force) throw new ForceNeeded(refusal);
  for (const { project, folder } of present) {
    unwrap(await ctx.git(project.environment).removeWorktree(project.path, folder.path, force));
    const kept = folder.branch !== undefined ? ` (branch ${folder.branch} kept)` : '';
    ctx.io.out(`Removed the worktree ${folder.path}${kept}.`);
  }
}

/** Makes again the worktrees of an instance that were removed, on their branch. */
async function restoreWorktrees(ctx: Context, instance: Instance): Promise<void> {
  for (const { project, folder } of await worktreesOf(ctx, instance)) {
    if (await folderExists(ctx, project.environment, folder.path)) continue;
    const git = ctx.git(project.environment);
    const plan: WorktreePlan =
      folder.branch !== undefined
        ? { mode: 'join', name: folder.branch, remoteOnly: false }
        : { mode: 'detached', from: (await git.baseBranch(project.path)) ?? 'HEAD' };
    unwrap(await git.addWorktree(project.path, folder.path, plan));
    ctx.io.out(
      folder.branch !== undefined
        ? `Worktree ${folder.path} made again on branch ${folder.branch}.`
        : `Worktree ${folder.path} made again, ${describeBranch(plan)}.`,
    );
  }
}

/** Says who else works in the project folders an instance goes back to. */
async function warnSharedFolders(ctx: Context, instance: Instance): Promise<void> {
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const instances = await loadOrFail(ctx.store, instancesSpec);
  for (const folder of instance.folders ?? []) {
    const project = projects.find((p) => p.id === folder.projectId);
    if (folder.worktree || !project) continue;
    const holder = mainFolderHolder(project, instances, instance.id);
    if (holder) ctx.io.out(`Warning: instance ${short(holder.id)} also works in ${project.path}.`);
  }
}

export async function resumeCommand(args: readonly string[], ctx: Context): Promise<void> {
  await resumeInstance(ctx, (await chosen(args, ctx, 'resume')).instance);
}

/** Opens an instance's conversation again, with the role it has; `more` adds to the launch. */
export async function resumeInstance(
  ctx: Context,
  chosenInstance: Instance,
  more: Pick<LaunchRequest, 'model' | 'effort'> = {},
): Promise<void> {
  const { instance, facts } = await sync(ctx, chosenInstance);
  const running = isRunning(instance, facts);
  // A session adopted from another terminal is closed there first.
  if (running && instance.adopted === true) {
    throw new CommandError(
      `Its session still runs in another terminal: ${runsElsewhere(short(instance.id))} Close it there, then resume it.`,
    );
  }
  // Refused before anything is made again.
  unwrap(transition(instance, 'resume', { running, now: ctx.now() }));
  await restoreWorktrees(ctx, instance);
  await restoreSupportClone(ctx, instance);
  if (!(await folderExists(ctx, instance.environment, instance.cwd))) {
    throw new CommandError(`The folder is gone: ${instance.cwd}`);
  }
  const resumed = await change(ctx, instance.id, (current) =>
    unwrap(transition(followed(current, facts, ctx.now()), 'resume', { running, now: ctx.now() })),
  );
  await warnSharedFolders(ctx, resumed);
  const sessionId = currentSessionId(resumed) ?? '';
  // A session closed before its first message left nothing to resume.
  const mode = facts.some((f) => f.sessionId === sessionId) ? 'resume' : 'start';
  // The agent CLI restores the agent a session ran as, not the definitions
  // it was given at launch: those are passed again.
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const folders = (resumed.folders ?? []).flatMap((folder) => {
    const project = projects.find((p) => p.id === folder.projectId);
    return project ? [{ project, path: folder.path }] : [];
  });
  const role = resumed.role;
  const agents =
    role !== undefined ? await roleAgents(ctx, role) : await unseenAgents(ctx, folders);
  ctx.io.out(`Instance ${label(resumed)} resuming in ${resumed.cwd}`);
  await launch(ctx, resumed, {
    mode,
    sessionId,
    ...more,
    // A role that only reads stays so: its restrictions are given at each launch.
    ...(role !== undefined ? { role, agent: ROLE_AGENTS[role] } : {}),
    ...(agents !== undefined ? { agents } : {}),
  });
}

export async function putAsideCommand(
  action: Exclude<InstanceAction, 'resume'>,
  args: readonly string[],
  ctx: Context,
): Promise<void> {
  const picked = await chosen(args, ctx, action);
  const { instance, facts } = await sync(ctx, picked.instance);
  const running = isRunning(instance, facts);
  // Refused before any worktree is touched.
  unwrap(transition(instance, action, { running, now: ctx.now() }));
  if (action === 'archive') {
    await removeWorktrees(ctx, instance, picked.force);
    await removeSupportClone(ctx, instance, picked.force);
  }
  const moved = await change(ctx, instance.id, (current) =>
    unwrap(transition(followed(current, facts, ctx.now()), action, { running, now: ctx.now() })),
  );
  ctx.io.out(`Instance ${label(moved)} is now ${moved.state}.`);
}

export async function forgetCommand(args: readonly string[], ctx: Context): Promise<void> {
  const picked = await chosen(args, ctx, 'forget');
  const { instance, facts } = await sync(ctx, picked.instance);
  unwrap(canForget(instance, isRunning(instance, facts)));
  await removeWorktrees(ctx, instance, picked.force);
  await removeSupportClone(ctx, instance, picked.force);
  await remove(ctx, instance.id);
  ctx.io.out(`Forgot instance ${label(instance)}. The agent's own files are untouched.`);
}
