// The analysis' recommendation for the rest of the workflow, under the rule of
// modes and models: what makes the flow safer or more capable applies at once;
// what makes it more automatic or cheaper waits for the user, on a card; the
// user's own choices stay.

import {
  isStepMode,
  type StepKind,
  type StepMode,
  type TemplateStep,
  type Workflow,
  type WorkflowStep,
} from '../domain/workflow.js';
import { fail, ok, type Result } from '../result.js';
import { changeMode, changeModel, skipStep } from './workflow.js';

/** The checks the analysis may add: each makes the flow safer. */
export const ADDABLE_KINDS = ['review', 'security-review', 'unit-tests', 'manual-test'] as const;
type AddableKind = (typeof ADDABLE_KINDS)[number];

const isAddable = (kind: string): kind is AddableKind =>
  (ADDABLE_KINDS as readonly string[]).includes(kind);

interface Entry<T> {
  readonly step: string;
  readonly value: T;
  readonly reason?: string;
}

export interface Recommendation {
  readonly complexity?: string;
  /** Why, for the user. */
  readonly reason: string;
  readonly modes: readonly Entry<StepMode>[];
  readonly models: readonly Entry<string>[];
  readonly skip: readonly { readonly step: string; readonly reason?: string }[];
  readonly add: readonly AddableKind[];
}

/** The changes waiting for the user, written as the tool takes them. */
export interface Proposals {
  readonly modes?: readonly string[];
  readonly models?: readonly string[];
  readonly skip?: readonly string[];
}

/** `name` or `name: reason`. */
function withReason(text: string): { head: string; reason?: string } {
  const at = text.indexOf(':');
  if (at < 0) return { head: text.trim() };
  const reason = text.slice(at + 1).trim();
  return { head: text.slice(0, at).trim(), ...(reason !== '' ? { reason } : {}) };
}

function pair(text: string): { step: string; value: string; reason?: string } | undefined {
  const { head, reason } = withReason(text);
  const at = head.indexOf('=');
  const step = head.slice(0, at).trim();
  const value = head.slice(at + 1).trim();
  if (at <= 0 || step === '' || value === '') return undefined;
  return { step, value, ...(reason !== undefined ? { reason } : {}) };
}

const asList = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** Reads the tool's arguments: `step=value`, each with an optional `: reason`. */
export function parseRecommendation(
  args: Readonly<Record<string, unknown>>,
): Result<Recommendation> {
  const modes: Entry<StepMode>[] = [];
  for (const text of asList(args.modes)) {
    const read = pair(text);
    if (read === undefined || !isStepMode(read.value)) {
      return fail(`"${withReason(text).head}" is not a step and a mode, such as review=human.`);
    }
    modes.push({ ...read, value: read.value });
  }
  const models: Entry<string>[] = [];
  for (const text of asList(args.models)) {
    const read = pair(text);
    if (read === undefined) {
      return fail(
        `"${withReason(text).head}" is not a step and a model, such as implementation=opus.`,
      );
    }
    models.push(read);
  }
  const skip = asList(args.skip).map((text) => {
    const { head, reason } = withReason(text);
    return { step: head, ...(reason !== undefined ? { reason } : {}) };
  });
  const add: AddableKind[] = [];
  for (const kind of asList(args.add).map((k) => k.trim())) {
    if (!isAddable(kind)) {
      return fail(
        `Only a check can be added: review, security-review, unit-tests or manual-test, not ${kind}.`,
      );
    }
    add.push(kind);
  }
  return ok({
    ...(typeof args.complexity === 'string' ? { complexity: args.complexity } : {}),
    reason: typeof args.reason === 'string' ? args.reason : '',
    modes,
    models,
    skip,
    add,
  });
}

export interface RecommendContext {
  /** The agent CLI's models, cheapest first. */
  readonly models: readonly string[];
  /** A new step of this kind, as a template would hold it: its permissions and model. */
  readonly newStep: (kind: StepKind) => TemplateStep;
  readonly now: string;
}

export interface RecommendResult {
  readonly workflow: Workflow;
  /** What changed at once, for the user: one line each. */
  readonly applied: readonly string[];
  /** What waits for the user. */
  readonly proposed: Proposals;
}

const written = (step: string, value: string, reason?: string) =>
  `${step}=${value}${reason !== undefined ? `: ${reason}` : ''}`;

const because = (reason: string | undefined) => (reason !== undefined ? `: ${reason}` : '');

/** A new step, placed before the delivery (or at the end), under a name no step has. */
function addCheck(workflow: Workflow, template: TemplateStep, now: string): Workflow {
  const taken = new Set(workflow.steps.map((s) => s.id));
  let id = template.id;
  for (let n = 2; taken.has(id); n++) id = `${template.id}-${String(n)}`;
  const step: WorkflowStep = {
    ...template,
    id,
    mode: template.kind === 'manual-test' ? 'human' : template.mode,
    state: 'pending',
    modeBy: 'analysis',
    modelBy: 'template',
    runs: 0,
  };
  const delivery = workflow.steps.findIndex((s) => s.kind === 'delivery');
  const at = delivery < 0 ? workflow.steps.length : delivery;
  return {
    ...workflow,
    steps: [...workflow.steps.slice(0, at), step, ...workflow.steps.slice(at)],
    events: [
      ...workflow.events,
      { at: now, by: 'analysis', stepId: id, kind: 'mode', value: step.mode, reason: 'added' },
    ],
  };
}

const unfinished = (workflow: Workflow, id: string) => {
  const step = workflow.steps.find((s) => s.id === id);
  return step !== undefined && step.state !== 'done' && step.state !== 'skipped';
};

/**
 * Applies the analysis' recommendation. An unknown step or model refuses the
 * whole recommendation, changing nothing, so the analysis can correct it.
 */
export function recommendWorkflow(
  workflow: Workflow,
  recommendation: Recommendation,
  ctx: RecommendContext,
): Result<RecommendResult> {
  const named = [...recommendation.modes, ...recommendation.models, ...recommendation.skip];
  const unknown = named.find((e) => !workflow.steps.some((s) => s.id === e.step));
  if (unknown) return fail(`No step ${unknown.step} in this workflow.`);
  const badModel = recommendation.models.find((m) => !ctx.models.includes(m.value));
  if (badModel) {
    return fail(`Unknown model ${badModel.value}: one of ${ctx.models.join(', ')}.`);
  }
  let current = workflow;
  const applied: string[] = [];
  const modes: string[] = [];
  const models: string[] = [];
  const skip: string[] = [];
  const request = (reason: string | undefined) => ({
    by: 'analysis' as const,
    ...(reason !== undefined ? { reason } : {}),
  });
  for (const entry of recommendation.modes) {
    if (!unfinished(current, entry.step)) continue;
    const result = changeMode(current, entry.step, entry.value, request(entry.reason), ctx.now);
    if (!result.ok) return result;
    current = result.value.workflow;
    if (result.value.outcome === 'applied') {
      applied.push(`${entry.step} becomes ${entry.value}${because(entry.reason)}`);
    }
    if (result.value.outcome === 'proposed') {
      modes.push(written(entry.step, entry.value, entry.reason));
    }
  }
  for (const entry of recommendation.models) {
    if (!unfinished(current, entry.step)) continue;
    const result = changeModel(
      current,
      entry.step,
      entry.value,
      request(entry.reason),
      ctx.models,
      ctx.now,
    );
    if (!result.ok) return result;
    current = result.value.workflow;
    if (result.value.outcome === 'applied') {
      applied.push(`${entry.step} runs on ${entry.value}${because(entry.reason)}`);
    }
    if (result.value.outcome === 'proposed') {
      models.push(written(entry.step, entry.value, entry.reason));
    }
  }
  for (const entry of recommendation.skip) {
    if (!unfinished(current, entry.step)) continue;
    skip.push(`${entry.step}${because(entry.reason)}`);
  }
  for (const kind of recommendation.add) {
    // A check already to come is enough.
    if (current.steps.some((s) => s.kind === kind && s.state === 'pending')) continue;
    current = addCheck(current, ctx.newStep(kind), ctx.now);
    applied.push(`${kind} added${because(recommendation.reason || undefined)}`);
  }
  return ok({
    workflow: current,
    applied,
    proposed: {
      ...(modes.length > 0 ? { modes } : {}),
      ...(models.length > 0 ? { models } : {}),
      ...(skip.length > 0 ? { skip } : {}),
    },
  });
}

/** Applies the changes of a card the user approved, as the user's own. */
export function applyProposals(
  workflow: Workflow,
  proposals: Proposals,
  ctx: { readonly models: readonly string[]; readonly now: string },
): Result<Workflow> {
  const read = parseRecommendation({
    reason: '',
    modes: proposals.modes ?? [],
    models: proposals.models ?? [],
    skip: proposals.skip ?? [],
  });
  if (!read.ok) return read;
  let current = workflow;
  for (const entry of read.value.modes) {
    const result = changeMode(current, entry.step, entry.value, { by: 'user' }, ctx.now);
    if (!result.ok) return result;
    current = result.value.workflow;
  }
  for (const entry of read.value.models) {
    const result = changeModel(
      current,
      entry.step,
      entry.value,
      { by: 'user' },
      ctx.models,
      ctx.now,
    );
    if (!result.ok) return result;
    current = result.value.workflow;
  }
  for (const entry of read.value.skip) {
    const result = skipStep(current, entry.step, ctx.now);
    if (!result.ok) return result;
    current = result.value;
  }
  return ok(current);
}
