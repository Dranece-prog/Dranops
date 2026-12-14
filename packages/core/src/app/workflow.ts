// The workflow engine: pure decisions over an instance's workflow. The desktop
// app runs the steps and opens the gates it asks for, and reports back.

import { fail, ok, type Result } from '../result.js';
import type { StatusFile } from '../agent/status-file.js';
import type { JobScope } from '../domain/scope.js';
import {
  checkTemplate,
  type ChangeAuthor,
  type StepKind,
  type StepMode,
  type Workflow,
  type WorkflowEvent,
  type WorkflowStep,
  type WorkflowTemplate,
} from '../domain/workflow.js';

/** How many times a step may run, the first included, before it fails for good. */
export const MAX_RUNS = 3;

/** The steps each scope keeps; the others are skipped. */
const SCOPE_KINDS: Record<Exclude<JobScope, 'full'>, readonly StepKind[]> = {
  analyse: ['analysis'],
  implement: ['plan', 'implementation', 'unit-tests', 'custom'],
  test: ['unit-tests', 'manual-test'],
  review: ['review', 'security-review'],
};

/** Steps that send work back to the implementation when they find it wrong. */
const REVIEWS: readonly StepKind[] = ['review', 'security-review', 'manual-test'];

/** Steps whose work a rework sends back to, latest first, when they can change the code. */
const WORK: readonly StepKind[] = ['implementation', 'unit-tests', 'custom'];

/**
 * A human step's gate comes after its work (the user approves a plan), except
 * the delivery's, which comes before (the user lets it push), and the manual
 * test's, which is the step itself.
 */
const gateBefore = (step: WorkflowStep) => step.kind === 'delivery' && step.approved !== true;

/** Copies a template into an instance's workflow; later edits of the template never reach it. */
export function applyTemplate(
  template: WorkflowTemplate,
  options: {
    readonly instanceId: string;
    readonly scope: JobScope;
    /** The agents defined where the instance runs. */
    readonly agents: readonly string[];
  },
): Result<Workflow> {
  const checked = checkTemplate(template);
  if (!checked.ok) return checked;
  for (const step of template.steps) {
    if (step.agent !== undefined && !options.agents.includes(step.agent)) {
      return fail(`The step ${step.id} runs as the agent ${step.agent}, which is not defined.`);
    }
  }
  const kept = options.scope === 'full' ? undefined : SCOPE_KINDS[options.scope];
  return ok({
    instanceId: options.instanceId,
    template: { id: template.id, name: template.name, version: template.version },
    steps: template.steps.map((step) => ({
      ...step,
      state: kept === undefined || kept.includes(step.kind) ? 'pending' : 'skipped',
      modeBy: 'template',
      modelBy: 'template',
      runs: 0,
    })),
    events: [],
    ...(options.scope !== 'full' ? { scope: options.scope } : {}),
  });
}

export type EngineAction =
  /** Run this step, on its model, with its permissions and feedback. */
  | { readonly kind: 'run'; readonly step: WorkflowStep }
  /** Open this step's gate: a card waits for the user. */
  | { readonly kind: 'gate'; readonly step: WorkflowStep }
  /** A step runs, or waits for the user: nothing to do. */
  | { readonly kind: 'wait'; readonly step: WorkflowStep }
  /** A step failed for good: the user decides (skip it, or change it). */
  | { readonly kind: 'stopped'; readonly step: WorkflowStep; readonly reason: string }
  | { readonly kind: 'finished' };

/** The current step: the first neither done nor skipped. */
function current(workflow: Workflow): WorkflowStep | undefined {
  return workflow.steps.find((s) => s.state !== 'done' && s.state !== 'skipped');
}

/** What the app does next. */
export function nextAction(workflow: Workflow): EngineAction {
  const step = current(workflow);
  if (step === undefined) return { kind: 'finished' };
  switch (step.state) {
    case 'running':
    case 'waiting':
      return { kind: 'wait', step };
    case 'failed':
      return { kind: 'stopped', step, reason: step.summary ?? 'The step failed.' };
    default:
      if (step.kind === 'manual-test') return { kind: 'gate', step };
      if (step.mode === 'human' && gateBefore(step)) return { kind: 'gate', step };
      return { kind: 'run', step };
  }
}

type Change = Omit<WorkflowEvent, 'at' | 'stepId'>;

/** Fields to set on a step; `undefined` clears an optional one. */
type StepUpdate = { readonly [K in keyof WorkflowStep]?: WorkflowStep[K] | undefined };

/** The workflow with one step changed and the event recorded. */
function changed(
  workflow: Workflow,
  step: WorkflowStep,
  update: StepUpdate,
  events: readonly Change[],
  now: string,
): Workflow {
  return {
    ...workflow,
    steps: workflow.steps.map((s) =>
      s.id === step.id ? withoutUndefined({ ...s, ...update }) : s,
    ),
    events: [...workflow.events, ...events.map((e) => ({ at: now, stepId: step.id, ...e }))],
  };
}

/** Drops the fields an update cleared, so that optional fields stay absent. */
function withoutUndefined(step: StepUpdate): WorkflowStep {
  return Object.fromEntries(
    Object.entries(step).filter(([, v]) => v !== undefined),
  ) as unknown as WorkflowStep;
}

function find(workflow: Workflow, stepId: string): Result<WorkflowStep> {
  const step = workflow.steps.find((s) => s.id === stepId);
  return step ? ok(step) : fail(`No step ${stepId} in this workflow.`);
}

/** The step starts running: the app launched it. */
export function startStep(
  workflow: Workflow,
  stepId: string,
  now: string,
  runner?: number,
): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.state !== 'pending')
    return fail(`The step ${stepId} is ${step.state}: it cannot start.`);
  return ok(
    changed(
      workflow,
      step,
      { state: 'running', runs: step.runs + 1, runner },
      [{ by: 'engine', kind: 'run', value: step.model ?? 'default' }],
      now,
    ),
  );
}

/** The step's session ended without a report: it waits to run again, its run counted. */
export function interruptStep(workflow: Workflow, stepId: string, now: string): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.state !== 'running') return fail(`The step ${stepId} is not running.`);
  return ok(
    changed(
      workflow,
      step,
      { state: 'pending' },
      [{ by: 'engine', kind: 'report', value: 'interrupted' }],
      now,
    ),
  );
}

/** A human step's gate opens: a card waits for the user. */
export function openGate(workflow: Workflow, stepId: string, now: string): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.mode !== 'human') return fail(`The step ${stepId} is automatic: it has no gate.`);
  if (step.state !== 'pending')
    return fail(`The step ${stepId} is ${step.state}: no gate to open.`);
  return ok(
    changed(
      workflow,
      step,
      { state: 'waiting' },
      [{ by: 'engine', kind: 'gate', value: 'open' }],
      now,
    ),
  );
}

/** The next model up, if the step's model is in the list and not its last. */
function modelUp(step: WorkflowStep, models: readonly string[]): string | undefined {
  if (step.model === undefined) return undefined;
  const at = models.indexOf(step.model);
  return at >= 0 ? models[at + 1] : undefined;
}

/** A step to run again, one model up when there is one; failed once out of runs or models. */
function again(
  workflow: Workflow,
  step: WorkflowStep,
  feedback: string,
  models: readonly string[],
  now: string,
  options: { readonly mustRaise: boolean },
): Workflow {
  const up = modelUp(step, models);
  if (step.runs >= MAX_RUNS || (options.mustRaise && up === undefined)) {
    return changed(workflow, step, { state: 'failed', summary: feedback }, [], now);
  }
  return changed(
    workflow,
    step,
    {
      state: 'pending',
      feedback,
      ...(up !== undefined ? { model: up, modelBy: 'engine' as const } : {}),
    },
    up !== undefined ? [{ by: 'engine', kind: 'model', value: up, reason: feedback }] : [],
    now,
  );
}

/** A review sends the work back: the latest work step before it runs again, then what follows. */
function sendBack(
  workflow: Workflow,
  review: WorkflowStep,
  feedback: string,
  models: readonly string[],
  now: string,
): Result<Workflow> {
  const at = workflow.steps.findIndex((s) => s.id === review.id);
  const target = workflow.steps
    .slice(0, at)
    .reverse()
    .find((s) => WORK.includes(s.kind) && s.state === 'done' && s.permissions.access === 'edit');
  if (target === undefined) {
    return ok(changed(workflow, review, { state: 'failed', summary: feedback }, [], now));
  }
  if (target.runs >= MAX_RUNS) {
    const reason = `The step ${target.id} ran ${String(MAX_RUNS)} times already: ${feedback}`;
    return ok(changed(workflow, review, { state: 'failed', summary: reason }, [], now));
  }
  const from = workflow.steps.findIndex((s) => s.id === target.id);
  let next: Workflow = {
    ...workflow,
    steps: workflow.steps.map((s, i) =>
      i > from && i <= at && s.state !== 'skipped' ? { ...s, state: 'pending' } : s,
    ),
  };
  const reopened = next.steps[from];
  if (reopened === undefined) return fail(`No step ${target.id} in this workflow.`);
  next = again(next, reopened, feedback, models, now, { mustRaise: false });
  return ok(next);
}

export interface StepReport {
  /**
   * `failed`: the work did not succeed, and runs again on a more capable model.
   * `blocked`: something outside the work stops it (a missing remote, access or
   * tool), which no model fixes: the step stops for the user. `rework`: a review
   * sends the work back. `needs-input`: the agent asks the user.
   */
  readonly outcome: 'done' | 'failed' | 'blocked' | 'rework' | 'needs-input';
  readonly summary: string;
}

/** A running step reports its end, or a question. */
export function reportStep(
  workflow: Workflow,
  stepId: string,
  report: StepReport,
  models: readonly string[],
  now: string,
): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.state !== 'running') return fail(`The step ${stepId} is not running.`);
  if (report.outcome === 'rework' && !REVIEWS.includes(step.kind)) {
    return fail('Only a review can send work back: report done or failed.');
  }
  const recorded = changed(
    workflow,
    step,
    { summary: report.summary, feedback: undefined },
    [{ by: 'agent', kind: 'report', value: report.outcome, reason: report.summary }],
    now,
  );
  const reported = recorded.steps.find((s) => s.id === stepId) ?? step;
  switch (report.outcome) {
    case 'needs-input':
      return ok(recorded);
    case 'done': {
      const gated = step.mode === 'human' && step.kind !== 'delivery';
      return ok(changed(recorded, reported, { state: gated ? 'waiting' : 'done' }, [], now));
    }
    case 'failed':
      return ok(again(recorded, reported, report.summary, models, now, { mustRaise: true }));
    case 'blocked':
      return ok(changed(recorded, reported, { state: 'failed' }, [], now));
    case 'rework':
      return sendBack(recorded, reported, report.summary, models, now);
  }
}

export interface GateDecision {
  readonly decision: 'approve' | 'rework';
  /** What to change: needed to rework. */
  readonly comment?: string;
}

/** The user decides a gate: approve, or send the step back with a comment. */
export function decideGate(
  workflow: Workflow,
  stepId: string,
  gate: GateDecision,
  now: string,
  models: readonly string[] = [],
): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.state !== 'waiting') return fail(`The step ${stepId} does not wait for the user.`);
  if (gate.decision === 'approve') {
    const event: Change = { by: 'user', kind: 'gate', value: 'approve' };
    return ok(
      gateBefore(step)
        ? changed(workflow, step, { state: 'pending', approved: true }, [event], now)
        : changed(workflow, step, { state: 'done' }, [event], now),
    );
  }
  const comment = gate.comment?.trim() ?? '';
  if (comment === '') return fail('Say what to change: a rework needs a comment.');
  const event: Change = { by: 'user', kind: 'gate', value: 'rework', reason: comment };
  // What the user tested, or was about to deliver, is the work: it goes back, not the gate.
  if (step.kind === 'manual-test' || gateBefore(step)) {
    const recorded = changed(workflow, step, { state: 'done' }, [event], now);
    const reviewed = recorded.steps.find((s) => s.id === stepId) ?? step;
    return sendBack(recorded, reviewed, comment, models, now);
  }
  if (step.runs >= MAX_RUNS) {
    return fail(
      `The step ${stepId} ran ${String(MAX_RUNS)} times already: approve it, skip it, or change it by hand.`,
    );
  }
  return ok(changed(workflow, step, { state: 'pending', feedback: comment }, [event], now));
}

/** The user skips a step that is not running. */
export function skipStep(workflow: Workflow, stepId: string, now: string): Result<Workflow> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (step.state === 'running') return fail(`The step ${stepId} is running: wait for its end.`);
  if (step.state === 'done' || step.state === 'skipped') {
    return fail(`The step ${stepId} is ${step.state} already.`);
  }
  return ok(
    changed(
      workflow,
      step,
      { state: 'skipped' },
      [{ by: 'user', kind: 'skip', value: 'skipped' }],
      now,
    ),
  );
}

/** `applied`: changed now. `proposed`: the user decides, on a card. `kept`: nothing changes. */
export type ChangeOutcome = 'applied' | 'proposed' | 'kept';

export interface ChangeRequest {
  readonly by: Extract<ChangeAuthor, 'user' | 'analysis' | 'agent'>;
  readonly reason?: string;
}

function finished(step: WorkflowStep): boolean {
  return step.state === 'done' || step.state === 'skipped';
}

/**
 * Changes a step's mode under the rule of modes: the user's choice wins and
 * stays; the analysis and agents may make a step human, when the user did not
 * choose its mode; only the user makes a step automatic.
 */
export function changeMode(
  workflow: Workflow,
  stepId: string,
  mode: StepMode,
  request: ChangeRequest,
  now: string,
): Result<{ workflow: Workflow; outcome: ChangeOutcome }> {
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (finished(step)) return fail(`The step ${stepId} is done already.`);
  const kept = { workflow, outcome: 'kept' as const };
  if (request.by !== 'user') {
    if (mode === 'auto') {
      if (request.by === 'agent') return fail('An agent cannot make a step automatic.');
      return ok(
        step.mode === 'auto' || step.modeBy === 'user' ? kept : { workflow, outcome: 'proposed' },
      );
    }
    if (step.mode === 'human' || step.modeBy === 'user') return ok(kept);
  }
  if (step.kind === 'manual-test' && mode === 'auto') {
    return fail(`The step ${stepId} is a manual test, done by the user: its mode is human.`);
  }
  const event: Change = {
    by: request.by,
    kind: 'mode',
    value: mode,
    ...(request.reason !== undefined ? { reason: request.reason } : {}),
  };
  // A gate that waits closes at once when the user makes its step automatic.
  const opened = step.state === 'waiting' && mode === 'auto';
  const state = opened
    ? gateBefore(step)
      ? { state: 'pending' as const, approved: true }
      : { state: 'done' as const }
    : retried(step, request);
  return ok({
    workflow: changed(workflow, step, { mode, modeBy: request.by, ...state }, [event], now),
    outcome: 'applied',
  });
}

/**
 * Changes a step's model under the rule of models: a more capable one from the
 * analysis applies at once, a cheaper one waits for the user, and the user's
 * own choice stays.
 */
export function changeModel(
  workflow: Workflow,
  stepId: string,
  model: string,
  request: ChangeRequest,
  models: readonly string[],
  now: string,
): Result<{ workflow: Workflow; outcome: ChangeOutcome }> {
  if (!models.includes(model)) return fail(`Unknown model ${model}: one of ${models.join(', ')}.`);
  if (request.by === 'agent') return fail('Only the user or the analysis changes a model.');
  const found = find(workflow, stepId);
  if (!found.ok) return found;
  const step = found.value;
  if (finished(step)) return fail(`The step ${stepId} is done already.`);
  const kept = { workflow, outcome: 'kept' as const };
  if (request.by === 'analysis') {
    if (step.model === model || step.modelBy === 'user') return ok(kept);
    const from = step.model === undefined ? -1 : models.indexOf(step.model);
    if (from < 0 || models.indexOf(model) < from) return ok({ workflow, outcome: 'proposed' });
  }
  const event: Change = {
    by: request.by,
    kind: 'model',
    value: model,
    ...(request.reason !== undefined ? { reason: request.reason } : {}),
  };
  return ok({
    workflow: changed(
      workflow,
      step,
      { model, modelBy: request.by, ...retried(step, request) },
      [event],
      now,
    ),
    outcome: 'applied',
  });
}

/**
 * A failed step the user changes runs again, working from its last report:
 * the user changed what made it fail, or what it runs with.
 */
function retried(step: WorkflowStep, request: ChangeRequest): StepUpdate {
  return step.state === 'failed' && request.by === 'user'
    ? { state: 'pending', feedback: step.summary }
    : {};
}

/**
 * Makes every automatic step that edits files human, as the engine, with the
 * reason: such a step would stop on a permission request anyway (the Windows
 * agent CLI asks before it changes a file inside WSL).
 */
export function humanEditing(
  workflow: Workflow,
  reason: string,
  now: string,
): { workflow: Workflow; changed: string[] } {
  let current = workflow;
  const changedIds: string[] = [];
  for (const step of workflow.steps) {
    if (step.permissions.access !== 'edit' || step.mode !== 'auto' || finished(step)) continue;
    current = changed(
      current,
      step,
      { mode: 'human', modeBy: 'engine' },
      [{ by: 'engine', kind: 'mode', value: 'human', reason }],
      now,
    );
    changedIds.push(step.id);
  }
  return { workflow: current, changed: changedIds };
}

// Amounts are kept to a hundredth of a cent, so that differences add up as written.
const amount = (usd: number): number => Math.round(usd * 10_000) / 10_000;

/**
 * What a step cost: the figure its own process left. Each step is a process of
 * its own, whose figure counts from zero; a figure written before the step
 * started is another process's, and the step's cost is then unknown.
 */
export function stepCost(
  status: Pick<StatusFile, 'ts' | 'costUsd'> | undefined,
  startedAt: string,
): number | undefined {
  if (status?.costUsd === undefined || Date.parse(status.ts) < Date.parse(startedAt)) {
    return undefined;
  }
  return amount(status.costUsd);
}

/** The workflow with a run's cost added to its step. */
export function addStepCost(workflow: Workflow, stepId: string, usd: number): Workflow {
  if (!workflow.steps.some((s) => s.id === stepId)) return workflow;
  return {
    ...workflow,
    steps: workflow.steps.map((s) =>
      s.id === stepId ? { ...s, costUsd: amount((s.costUsd ?? 0) + usd) } : s,
    ),
  };
}

/** The workflow with the permission requests a run met added to its step. */
export function addPermissionRequests(workflow: Workflow, stepId: string, count: number): Workflow {
  if (count <= 0) return workflow;
  return {
    ...workflow,
    steps: workflow.steps.map((s) =>
      s.id === stepId ? { ...s, permissionRequests: (s.permissionRequests ?? 0) + count } : s,
    ),
  };
}

/** What the steps cost together; undefined when none has a cost. */
export function workflowCost(workflow: Workflow): number | undefined {
  const costs = workflow.steps.flatMap((s) => (s.costUsd !== undefined ? [s.costUsd] : []));
  return costs.length === 0 ? undefined : amount(costs.reduce((a, b) => a + b, 0));
}

export const TICKET_STAGES = ['triage', 'analysis', 'plan', 'execution', 'review', 'done'] as const;
export type TicketStage = (typeof TICKET_STAGES)[number];

const STAGE_OF: Record<StepKind, TicketStage> = {
  analysis: 'analysis',
  plan: 'plan',
  implementation: 'execution',
  'unit-tests': 'execution',
  custom: 'execution',
  review: 'review',
  'security-review': 'review',
  'manual-test': 'review',
  delivery: 'review',
};

/** Where a ticket stands, from its workflow: triage before any. */
export function ticketStage(workflow: Workflow | undefined): TicketStage {
  if (workflow === undefined) return 'triage';
  const step = current(workflow);
  return step === undefined ? 'done' : STAGE_OF[step.kind];
}
