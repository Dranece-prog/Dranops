// Workflows from the command line: the runner that starts each step as the
// session resumed with the step's model, permissions and prompt, the gates the
// user decides, and the changes the user makes to an instance's workflow.

import { parseArgs } from 'node:util';

import { defaultModel, MODELS, SHIPPED_TEMPLATES, stepPermissions } from '@dranops/agent-claude';
import {
  addPermissionRequests,
  addReviewStep,
  addStepCost,
  stepCost,
  workflowCost,
  isSuggestedReview,
  noteSuggestions,
  notesToDeliver,
  markDelivered,
  reviewStep,
  suggestReviews,
  type SuggestedReview,
  runLogEntry,
  findTicket,
  notesSpec,
  projectsSpec,
  ticketPrompt,
  ticketsSpec,
  applyTemplate,
  changeMode,
  changeModel,
  currentSessionId,
  decideGate,
  instancesSpec,
  interruptStep,
  isStepMode,
  nextAction,
  openGate,
  skipStep,
  startStep,
  stepPrompt,
  templatesSpec,
  workflowsSpec,
  type Instance,
  type JobScope,
  type LaunchAgent,
  type LaunchRequest,
  type Result,
  type Workflow,
  type WorkflowStep,
  type WorkflowTemplate,
} from '@dranops/core';

import {
  CommandError,
  loadOrFail,
  UsageError,
  updateOrFail,
  type Context,
  type WslAgentFound,
} from '../context.js';
import { unseenAgents } from './agents.js';
import { loadSettings } from './config.js';
import { chosen, label, launchAgent, short } from './instances.js';

export const WORKFLOW_USAGE = [
  'dranops step <instance|ticket>',
  'dranops gate <instance|ticket> <step> approve|rework [--comment <text>]',
  'dranops workflow <instance|ticket>',
  'dranops workflow mode <instance|ticket> <step> auto|human',
  'dranops workflow model <instance|ticket> <step> <model>',
  'dranops workflow skip <instance|ticket> <step>',
  'dranops workflow add <instance|ticket> security|performance|dead-code',
];

/** How often the runner looks whether the running step reported. */
const REPORT_POLL_MS = 1000;

/**
 * Looks, after a step reported, for the end of its turn: the agent writes its
 * last message and the status line its figure. The process ends then, or
 * after this many looks.
 */
const TURN_END_POLLS = 30;

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new CommandError(result.error);
  return result.value;
}

/** The shipped templates, then the user's. */
export async function allTemplates(ctx: Context): Promise<WorkflowTemplate[]> {
  return [...SHIPPED_TEMPLATES, ...(await loadOrFail(ctx.store, templatesSpec))];
}

/** A template by its id or its name. */
export function findTemplate(
  templates: readonly WorkflowTemplate[],
  wanted: string,
): Result<WorkflowTemplate> {
  const found =
    templates.find((t) => t.id === wanted) ??
    templates.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
  if (found) return { ok: true, value: found };
  const known = templates.map((t) => `${t.id} (${t.name})`).join(', ');
  return { ok: false, error: `No workflow template "${wanted}": ${known}.` };
}

/** `step=value` pairs from repeated options. */
function pairs(values: readonly string[] | undefined, what: 'mode' | 'model'): [string, string][] {
  return (values ?? []).map((value) => {
    const at = value.indexOf('=');
    const step = value.slice(0, at);
    const choice = value.slice(at + 1);
    const valid = at > 0 && choice !== '' && (what === 'model' || isStepMode(choice));
    if (!valid) {
      throw new CommandError(
        what === 'mode'
          ? `"${value}" is not a step and a mode, such as review=human.`
          : `"${value}" is not a step and a model, such as implementation=opus.`,
      );
    }
    return [step, choice];
  });
}

/**
 * The workflow of a new instance: the template applied to its scope, with the
 * modes and models the user chose on the card, recorded as the user's.
 */
export function workflowFor(
  template: WorkflowTemplate,
  input: {
    readonly instanceId: string;
    readonly scope: JobScope;
    /** Agents defined where the instance runs; absent, not checked yet. */
    readonly agents?: readonly string[];
    readonly modes?: readonly string[] | undefined;
    readonly models?: readonly string[] | undefined;
    /** The effort chosen for the job. */
    readonly effort?: string | undefined;
    readonly now: string;
  },
): Workflow {
  const agents = input.agents ?? template.steps.flatMap((s) => (s.agent ? [s.agent] : []));
  const applied = unwrap(
    applyTemplate(template, { instanceId: input.instanceId, scope: input.scope, agents }),
  );
  let workflow: Workflow = {
    ...applied,
    // A job that only tests runs the tests: its tests step changes nothing.
    steps: applied.steps.map((s) =>
      input.scope === 'test' && s.kind === 'unit-tests'
        ? { ...s, permissions: stepPermissions(s.kind, input.scope) }
        : s,
    ),
    ...(input.effort !== undefined ? { effort: input.effort } : {}),
  };
  for (const [step, mode] of pairs(input.modes, 'mode')) {
    if (!isStepMode(mode)) continue;
    workflow = unwrap(changeMode(workflow, step, mode, { by: 'user' }, input.now)).workflow;
  }
  for (const [step, model] of pairs(input.models, 'model')) {
    workflow = unwrap(
      changeModel(workflow, step, model, { by: 'user' }, MODELS, input.now),
    ).workflow;
  }
  return workflow;
}

async function loadWorkflow(ctx: Context, instance: Instance): Promise<Workflow> {
  const found = (await loadOrFail(ctx.store, workflowsSpec)).find(
    (w) => w.instanceId === instance.id,
  );
  if (!found) throw new CommandError(`Instance ${label(instance)} follows no workflow.`);
  return found;
}

/** Changes an instance's workflow as it is stored now; the changed one. */
async function changeWorkflow(
  ctx: Context,
  instance: Instance,
  apply: (workflow: Workflow) => Workflow,
): Promise<Workflow> {
  let changed: Workflow | undefined;
  await updateOrFail(ctx.store, workflowsSpec, (items) =>
    items.map((w) => {
      if (w.instanceId !== instance.id) return w;
      changed = apply(w);
      return changed;
    }),
  );
  if (!changed) throw new CommandError(`Instance ${label(instance)} follows no workflow.`);
  return changed;
}

/** What the first launch of a workflow carries beyond the step: the ticket and the session's setup. */
export interface FirstLaunch {
  readonly ticketPrompt?: string;
  readonly agent?: string;
  readonly found?: WslAgentFound;
}

/** Folders and agents every launch of the instance gets again. */
interface Setup {
  readonly extraDirs?: readonly string[];
  readonly agents?: Readonly<Record<string, LaunchAgent>>;
}

const waits = (instance: Instance, step: WorkflowStep) =>
  `Step ${step.id} waits for you: approve or rework it in Dranops, or run dranops gate ${short(instance.id)} ${step.id} approve.`;

/**
 * Runs the workflow from where it is: each step to run is the session resumed
 * with the step's model, permissions and prompt, ended once the step reported;
 * a gate opens and the runner stops, as at the end, a failure, or a step that
 * ended without a report.
 */
export async function runWorkflow(
  ctx: Context,
  instanceId: string,
  setup: Setup,
  first?: FirstLaunch,
): Promise<void> {
  const { language } = await loadSettings(ctx);
  let firstLaunch = first;
  for (;;) {
    const instance = (await loadOrFail(ctx.store, instancesSpec)).find((i) => i.id === instanceId);
    if (!instance) throw new CommandError(`Instance ${short(instanceId)} is gone.`);
    const workflow = await loadWorkflow(ctx, instance);
    const action = nextAction(workflow);
    switch (action.kind) {
      case 'finished':
        ctx.io.out('The workflow is done.');
        if (workflow.loggedAt === undefined && (await logRun(ctx, instance, workflow))) {
          await changeWorkflow(ctx, instance, (w) => ({ ...w, loggedAt: ctx.now() }));
        }
        return;
      case 'stopped':
        ctx.io.out(
          `Step ${action.step.id} failed: ${action.reason} Skip it or change it, then run dranops step ${short(instance.id)}.`,
        );
        return;
      case 'gate':
        await changeWorkflow(ctx, instance, (w) => unwrap(openGate(w, action.step.id, ctx.now())));
        ctx.io.out(waits(instance, action.step));
        return;
      case 'wait':
        if (action.step.state === 'waiting') {
          ctx.io.out(waits(instance, action.step));
          return;
        }
        if (action.step.runner !== undefined && ctx.isAlive(action.step.runner)) {
          throw new CommandError(`Step ${action.step.id} is running already.`);
        }
        // Its terminal was closed, or Dranops stopped, while it ran.
        await changeWorkflow(ctx, instance, (w) =>
          unwrap(interruptStep(w, action.step.id, ctx.now())),
        );
        ctx.io.out(
          `The step ${action.step.id} was left running by a Dranops that has stopped: it runs again.`,
        );
        continue;
      case 'run':
        break;
    }
    const step = action.step;
    await changeWorkflow(ctx, instance, (w) => unwrap(startStep(w, step.id, ctx.now(), ctx.pid)));
    // A master's notes reach the child at its next step, once.
    const notes = notesToDeliver(await loadOrFail(ctx.store, notesSpec), instance.id);
    if (notes.length > 0) {
      const ids = notes.map((n) => n.id);
      await updateOrFail(ctx.store, notesSpec, (all) => markDelivered(all, ids, ctx.now()));
    }
    const agent = step.agent ?? firstLaunch?.agent;
    const request: LaunchRequest = {
      mode: firstLaunch !== undefined ? 'start' : 'resume',
      sessionId: currentSessionId(instance) ?? '',
      ...(step.model !== undefined ? { model: step.model } : {}),
      permissions: step.permissions,
      ...(agent !== undefined ? { agent } : {}),
      ...(setup.agents !== undefined ? { agents: setup.agents } : {}),
      ...(workflow.effort !== undefined ? { effort: workflow.effort } : {}),
      ...(setup.extraDirs !== undefined && setup.extraDirs.length > 0
        ? { extraDirs: setup.extraDirs }
        : {}),
      prompt: stepPrompt(step, {
        language: language,
        ...(firstLaunch?.ticketPrompt !== undefined ? { ticket: firstLaunch.ticketPrompt } : {}),
        ...(step.feedback !== undefined ? { feedback: step.feedback } : {}),
        ...(notes.length > 0 ? { notes: notes.map((n) => n.text) } : {}),
        ...(workflow.scope !== undefined ? { scope: workflow.scope } : {}),
        workflow: {
          steps: workflow.steps.map((s) => ({
            id: s.id,
            mode: s.mode,
            ...(s.model !== undefined ? { model: s.model } : {}),
          })),
          models: MODELS,
        },
      }),
    };
    const sessionId = currentSessionId(instance) ?? '';
    const startedAt = ctx.now();
    const askedBefore = await permissionRequests(ctx, sessionId);
    const ended = await runStep(ctx, instance, step, request, firstLaunch, startedAt);
    const spent = stepCost(await ctx.hooks.status(sessionId), startedAt);
    const asked = (await permissionRequests(ctx, sessionId)) - askedBefore;
    if ((spent !== undefined && spent > 0) || asked > 0) {
      await changeWorkflow(ctx, instance, (w) =>
        addPermissionRequests(
          spent !== undefined && spent > 0 ? addStepCost(w, step.id, spent) : w,
          step.id,
          asked,
        ),
      );
    }
    const after = (await loadWorkflow(ctx, instance)).steps.find((s) => s.id === step.id);
    if (!ended || after?.state === 'running') {
      await changeWorkflow(ctx, instance, (w) => unwrap(interruptStep(w, step.id, ctx.now())));
      ctx.io.out(
        `The step ${step.id} ended without a report. Run it again with: dranops step ${short(instance.id)}`,
      );
      return;
    }
    const how = step.model !== undefined ? `${step.mode}, ${step.model}` : step.mode;
    if (after?.state === 'done' && after.kind !== 'delivery') {
      await noteOnTicket(ctx, instance, `${step.id} (${how}): ${after.summary ?? ''}`.trimEnd());
    }
    if (after?.state === 'pending') {
      const said = sentBack(workflow, await loadWorkflow(ctx, instance), step, how);
      if (said !== undefined) {
        ctx.io.out(said);
        await noteOnTicket(ctx, instance, said);
      }
    }
    if (after?.state === 'done' && WORK_KINDS.includes(after.kind)) {
      await suggest(ctx, instance);
    }
    if (after?.kind === 'delivery' && after.state === 'done') {
      await deliver(ctx, instance, after.summary ?? '');
    }
    if (after?.state === 'pending' && after.model !== step.model && after.model !== undefined) {
      ctx.io.out(
        `Step ${step.id} failed: ${after.feedback ?? ''} It runs again on ${after.model}.`,
      );
      await noteOnTicket(
        ctx,
        instance,
        `${step.id} failed on ${step.model ?? '?'}: ${after.feedback ?? ''} It runs again on ${after.model}.`,
      );
    }
    firstLaunch = undefined;
  }
}

/**
 * What to say when a review sent the work back: to which step, why, and the
 * model that step runs again on when it was raised. Undefined otherwise.
 */
function sentBack(
  before: Workflow,
  after: Workflow,
  review: WorkflowStep,
  how: string,
): string | undefined {
  const report = after.events.filter((e) => e.stepId === review.id && e.kind === 'report').at(-1);
  if (report?.value !== 'rework') return undefined;
  const target = after.steps.find(
    (s) => s.id !== review.id && s.state === 'pending' && s.feedback !== undefined,
  );
  if (target === undefined) return undefined;
  const was = before.steps.find((s) => s.id === target.id)?.model;
  const raised =
    target.model !== undefined && target.model !== was ? ` It runs again on ${target.model}.` : '';
  return `${review.id} (${how}) sent the work back to ${target.id}: ${report.reason ?? ''}${raised}`;
}

/**
 * What follows a delivery step the agent did (it pushed the branch): the pull
 * request of the branch, closing the ticket's issue, and the ticket told. What
 * cannot be done is said, the work being delivered all the same.
 */
async function deliver(ctx: Context, instance: Instance, summary: string): Promise<void> {
  if (instance.ticket === undefined) return;
  const [tickets, projects] = await Promise.all([
    loadOrFail(ctx.store, ticketsSpec),
    loadOrFail(ctx.store, projectsSpec),
  ]);
  const ticket = findTicket(tickets, instance.ticket.id);
  if (!ticket) return;
  const main = instance.folders?.[0];
  const project = projects.find((p) => p.id === (main?.projectId ?? instance.projectIds[0]));
  const link = project?.github;
  const issue =
    link !== undefined && ticket.ref.source === 'github' && ticket.ref.id.startsWith(`${link.key}-`)
      ? ticket.ref.id.slice(link.key.length + 1)
      : undefined;
  let pull: string | undefined;
  if (project !== undefined && link !== undefined && main?.branch !== undefined) {
    const gh = (args: string[]) => ctx.gh(project.environment, args);
    const repo = ['--repo', link.repo, '--head', main.branch];
    const listed = await gh(['pr', 'list', ...repo, '--state', 'open', '--json', 'url']);
    const open = listed.ok ? openPull(listed.value.out) : undefined;
    if (open !== undefined) {
      pull = open;
      ctx.io.out(`The pull request ${open} is open already.`);
    } else {
      const created = listed.ok
        ? await gh([
            'pr',
            'create',
            ...repo,
            '--title',
            `${ticket.ref.id}: ${ticket.title}`,
            '--body',
            `${summary}${issue !== undefined ? `\n\nCloses #${issue}` : ''}`,
          ])
        : listed;
      if (created.ok) {
        pull = created.value.out.trim().split(/\r?\n/).at(-1);
        ctx.io.out(`Opened the pull request ${pull ?? ''}.`);
      } else {
        ctx.io.out(`Could not open the pull request: ${created.error}. Open it by hand.`);
      }
    }
  }
  if (issue !== undefined && project !== undefined && link !== undefined) {
    if (pull === undefined) return;
    const commented = await ctx.gh(project.environment, [
      'issue',
      'comment',
      issue,
      '--repo',
      link.repo,
      '--body',
      `Delivered: ${summary}\n\nPull request: ${pull}`,
    ]);
    ctx.io.out(
      commented.ok
        ? `Commented on ${ticket.ref.id}.`
        : `Could not comment on ${ticket.ref.id}: ${commented.error}.`,
    );
    return;
  }
  if (ticket.ref.source === 'local') {
    const text = `Delivered: ${summary}${pull !== undefined ? `\nPull request: ${pull}` : ''}`;
    await noteOnTicket(ctx, instance, text, 'user');
    ctx.io.out(`Noted the delivery on ${ticket.ref.id}.`);
  }
}

/**
 * A note on the instance's ticket, kept by Dranops: what a step did stays
 * readable on the ticket though no one clicked. Nothing leaves the machine.
 */
async function noteOnTicket(
  ctx: Context,
  instance: Instance,
  text: string,
  author: 'agent' | 'user' = 'agent',
): Promise<void> {
  const ticket = instance.ticket?.id;
  if (ticket === undefined) return;
  await updateOrFail(ctx.store, notesSpec, (notes) => [
    ...notes,
    { id: ctx.newId(), createdAt: ctx.now(), text, author, instanceId: instance.id, ticket },
  ]);
}

/** How many permission requests the session met so far. */
async function permissionRequests(ctx: Context, sessionId: string): Promise<number> {
  if (sessionId === '') return 0;
  const events = await ctx.hooks.events(sessionId);
  return events.filter((e) => e.event === 'PermissionRequest').length;
}

/** Steps whose end changes the branch: the change is read again for reviews worth suggesting. */
const WORK_KINDS: readonly string[] = ['implementation', 'unit-tests', 'custom'];

const REVIEW_NAME: Readonly<Record<SuggestedReview, string>> = {
  security: 'a security review',
  performance: 'a performance review',
  'dead-code': 'a dead-code review',
};

/** Reads the branch's change since its base and records the reviews it calls for, saying the new ones. */
async function suggest(ctx: Context, instance: Instance): Promise<void> {
  const main = instance.folders?.[0];
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const project = projects.find((p) => p.id === (main?.projectId ?? instance.projectIds[0]));
  if (!project) return;
  const git = ctx.git(project.environment);
  const root = await git.root(main?.path ?? instance.cwd);
  const base = root !== undefined ? await git.baseBranch(root) : undefined;
  const change = root !== undefined && base !== undefined ? await git.diff(root, base) : undefined;
  if (change === undefined) return;
  let added: ReturnType<typeof noteSuggestions>['added'] = [];
  await changeWorkflow(ctx, instance, (w) => {
    const noted = noteSuggestions(w, suggestReviews(change));
    added = noted.added;
    return noted.workflow;
  });
  for (const s of added) {
    ctx.io.out(
      `Suggested: ${REVIEW_NAME[s.review]}, as ${s.reason}. Add it with: dranops workflow add ${short(instance.id)} ${s.review}`,
    );
  }
}

/**
 * The run log's line of a finished job; a log that cannot be written is said,
 * not fatal. Whether it was written.
 */
async function logRun(ctx: Context, instance: Instance, workflow: Workflow): Promise<boolean> {
  const costUsd = workflowCost(workflow);
  const entry = runLogEntry(workflow, {
    ...(instance.ticket !== undefined ? { ticket: instance.ticket.id } : {}),
    outcome: 'finished',
    endedAt: ctx.now(),
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(workflow.suggestions !== undefined && workflow.suggestions.length > 0
      ? {
          suggestions: {
            made: workflow.suggestions.map((s) => s.review),
            followed: workflow.suggestions.filter((s) => s.followed).map((s) => s.review),
          },
        }
      : {}),
  });
  try {
    await ctx.runLog(entry);
    return true;
  } catch (error) {
    ctx.io.err(`The run log could not be written: ${(error as Error).message}`);
    return false;
  }
}

/** The url of the first open pull request `gh pr list --json url` printed. */
function openPull(out: string): string | undefined {
  try {
    const listed = JSON.parse(out) as unknown;
    if (!Array.isArray(listed)) return undefined;
    const first = listed[0] as { url?: unknown } | undefined;
    return typeof first?.url === 'string' ? first.url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs one step's session until the step reports, then ends it. False when the
 * launch failed after the first one: the runner stops, the step to run again.
 */
async function runStep(
  ctx: Context,
  instance: Instance,
  step: WorkflowStep,
  request: LaunchRequest,
  first: FirstLaunch | undefined,
  startedAt: string,
): Promise<boolean> {
  const stop = new AbortController();
  // Read by the watcher while the launch runs, set when it ends.
  const launch = { open: true };
  const watch = (async () => {
    while (launch.open) {
      await ctx.sleep(REPORT_POLL_MS);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set by the launch meanwhile
      if (!launch.open) return;
      const now = (await loadWorkflow(ctx, instance)).steps.find((s) => s.id === step.id);
      if (now?.state !== 'running') {
        await turnEnd(ctx, request.sessionId, startedAt, () => launch.open);
        stop.abort();
        return;
      }
    }
  })();
  try {
    await launchAgent(ctx, instance, request, {
      found: first?.found,
      stop: stop.signal,
    });
    return true;
  } catch (error) {
    // Nothing started on the first launch: the start removes what it made.
    if (first !== undefined) throw error;
    ctx.io.err((error as Error).message);
    return false;
  } finally {
    launch.open = false;
    await watch;
  }
}

/** Waits for the session's turn to end (its Stop event), while the launch is open, for a while at most. */
async function turnEnd(
  ctx: Context,
  sessionId: string,
  since: string,
  open: () => boolean,
): Promise<void> {
  for (let look = 0; look < TURN_END_POLLS && open(); look++) {
    const events = await ctx.hooks.events(sessionId);
    if (events.some((e) => e.event === 'Stop' && Date.parse(e.ts) >= Date.parse(since))) return;
    await ctx.sleep(REPORT_POLL_MS);
  }
}

/** `dranops step`: runs the workflow from where it is. */
export async function stepCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { instance } = await chosen(args, ctx, 'step');
  await loadWorkflow(ctx, instance);
  const extraDirs = (instance.folders ?? []).slice(1).map((f) => f.path);
  // The agent CLI restores the agent a session ran as, not the definitions it
  // was given at launch: the steps run from here get them again.
  const projects = await loadOrFail(ctx.store, projectsSpec);
  const folders = (instance.folders ?? []).flatMap((folder) => {
    const project = projects.find((p) => p.id === folder.projectId);
    return project ? [{ project, path: folder.path }] : [];
  });
  const agents = await unseenAgents(ctx, folders);
  await runWorkflow(
    ctx,
    instance.id,
    {
      ...(extraDirs.length > 0 ? { extraDirs } : {}),
      ...(agents !== undefined ? { agents } : {}),
    },
    await firstLaunchAgain(ctx, instance, extraDirs),
  );
}

/**
 * The first launch again, when the session never started: the agent CLI left
 * before it (the folder was not trusted, say), so there is nothing to resume
 * and the ticket was never read. Undefined when the session started.
 */
async function firstLaunchAgain(
  ctx: Context,
  instance: Instance,
  otherFolders: readonly string[],
): Promise<FirstLaunch | undefined> {
  const sessionId = currentSessionId(instance);
  if (sessionId === undefined) return undefined;
  const events = await ctx.hooks.events(sessionId);
  if (events.some((e) => e.event === 'SessionStart')) return undefined;
  const ticket =
    instance.ticket !== undefined
      ? findTicket(await loadOrFail(ctx.store, ticketsSpec), instance.ticket.id)
      : undefined;
  if (ticket === undefined) return {};
  const { language } = await loadSettings(ctx);
  return {
    ticketPrompt: ticketPrompt(ticket, {
      language,
      otherFolders,
      ask: false,
    }),
  };
}

/** `dranops gate`: the user decides a step that waits. */
export async function gateCommand(args: readonly string[], ctx: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { comment: { type: 'string' } },
  });
  const [ref, stepId, decision] = positionals;
  if (
    ref === undefined ||
    stepId === undefined ||
    (decision !== 'approve' && decision !== 'rework')
  ) {
    throw new UsageError('gate needs an instance, a step, and approve or rework');
  }
  const { instance } = await chosen([ref], ctx, 'gate');
  await changeWorkflow(ctx, instance, (w) =>
    unwrap(
      decideGate(
        w,
        stepId,
        { decision, ...(values.comment !== undefined ? { comment: values.comment } : {}) },
        ctx.now(),
        MODELS,
      ),
    ),
  );
  ctx.io.out(
    decision === 'approve'
      ? `Step ${stepId} approved.`
      : `Step ${stepId} goes back with your comment.`,
  );
}

/** `dranops workflow`: shows an instance's workflow, or changes a step. */
export async function workflowCommand(args: readonly string[], ctx: Context): Promise<void> {
  const [first, ...rest] = args;
  switch (first) {
    case 'mode': {
      const [ref, stepId, mode] = rest;
      if (ref === undefined || stepId === undefined || mode === undefined || !isStepMode(mode)) {
        throw new UsageError('workflow mode needs an instance, a step, and auto or human');
      }
      const { instance } = await chosen([ref], ctx, 'workflow');
      await changeWorkflow(
        ctx,
        instance,
        (w) => unwrap(changeMode(w, stepId, mode, { by: 'user' }, ctx.now())).workflow,
      );
      ctx.io.out(`Step ${stepId} is now ${mode}.`);
      return;
    }
    case 'model': {
      const [ref, stepId, model] = rest;
      if (ref === undefined || stepId === undefined || model === undefined) {
        throw new UsageError('workflow model needs an instance, a step and a model');
      }
      const { instance } = await chosen([ref], ctx, 'workflow');
      await changeWorkflow(
        ctx,
        instance,
        (w) => unwrap(changeModel(w, stepId, model, { by: 'user' }, MODELS, ctx.now())).workflow,
      );
      ctx.io.out(`Step ${stepId} now runs on ${model}.`);
      return;
    }
    case 'add': {
      const [ref, review] = rest;
      if (ref === undefined || review === undefined) {
        throw new UsageError('workflow add needs an instance and a review');
      }
      if (!isSuggestedReview(review)) {
        throw new CommandError(`"${review}" is not a review: security, performance or dead-code.`);
      }
      const { instance } = await chosen([ref], ctx, 'workflow');
      const { language } = await loadSettings(ctx);
      const shape = reviewStep(review, language);
      const step = {
        ...shape,
        mode: 'auto' as const,
        permissions: stepPermissions(shape.kind),
        model: defaultModel(shape.kind),
      };
      const before = await loadWorkflow(ctx, instance);
      const changed = await changeWorkflow(ctx, instance, (w) =>
        addReviewStep(w, review, step, ctx.now()),
      );
      const addedStep = changed.steps.find((s) => !before.steps.some((b) => b.id === s.id));
      if (addedStep === undefined) {
        ctx.io.out(`Step ${step.id} is to come already.`);
        return;
      }
      const delivery = changed.steps.some((s) => s.kind === 'delivery');
      ctx.io.out(`Step ${addedStep.id} added ${delivery ? 'before the delivery' : 'at the end'}.`);
      return;
    }
    case 'skip': {
      const [ref, stepId] = rest;
      if (ref === undefined || stepId === undefined) {
        throw new UsageError('workflow skip needs an instance and a step');
      }
      const { instance } = await chosen([ref], ctx, 'workflow');
      await changeWorkflow(ctx, instance, (w) => unwrap(skipStep(w, stepId, ctx.now())));
      ctx.io.out(`Step ${stepId} skipped.`);
      return;
    }
    default: {
      const { instance } = await chosen(args, ctx, 'workflow');
      const workflow = await loadWorkflow(ctx, instance);
      const { template } = workflow;
      if (template) {
        ctx.io.out(`${template.name} (${template.id}, version ${String(template.version)})`);
      }
      for (const step of workflow.steps) {
        const cost =
          step.costUsd === undefined
            ? ''
            : step.costUsd > 0 && step.costUsd < 0.01
              ? '<$0.01'
              : `$${step.costUsd.toFixed(2)}`;
        ctx.io.out(
          `  ${step.id.padEnd(16)} ${step.mode.padEnd(6)} ${step.state.padEnd(8)} ${(step.model ?? '').padEnd(7)} ${cost}`.trimEnd(),
        );
      }
    }
  }
}
