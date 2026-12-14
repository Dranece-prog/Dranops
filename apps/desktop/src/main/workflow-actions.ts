// What the window asks of a workflow: the user's decision at a gate, a step's
// mode or model, a skipped step, and templates saved from the editor or from an
// instance. The engine decides; this side only stores and says why it refused.

import { defaultModel, MODELS, SHIPPED_TEMPLATES, stepPermissions } from '@dranops/agent-claude';
import {
  addReviewStep,
  isSuggestedReview,
  reviewStep,
  type Language,
  applyProposals,
  changeMode,
  changeModel,
  checkTemplate,
  decideGate,
  isStepMode,
  nextAction,
  skipStep,
  STEP_KINDS,
  ticketStage,
  type Result,
  type StepKind,
  type TemplateStep,
  type Workflow,
  type WorkflowTemplate,
} from '@dranops/core';

import type {
  InstanceView,
  Message,
  Outcome,
  TemplateDraft,
  TemplateStepView,
  TemplateView,
  TicketView,
  WorkflowView,
} from '../shared/contract.js';
import type { Source } from './source.js';

export interface WorkflowActionContext {
  readonly source: Source;
  now(): string;
  newId(prefix: string): string;
}

const refused = (reason: string): { ok: false; error: Message } => ({
  ok: false,
  error: { key: 'error.workflow', params: { reason } },
});

const gone = (): { ok: false; error: Message } => ({ ok: false, error: { key: 'error.gone' } });

export function workflowView(workflow: Workflow): WorkflowView {
  return {
    ...(workflow.template ? { template: workflow.template } : {}),
    stage: ticketStage(workflow),
    next: nextAction(workflow).kind,
    ...(workflow.suggestions !== undefined ? { suggestions: workflow.suggestions } : {}),
    steps: workflow.steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      mode: s.mode,
      state: s.state,
      modeBy: s.modeBy,
      runs: s.runs,
      ...(s.model !== undefined ? { model: s.model } : {}),
      ...(s.title !== undefined ? { title: s.title } : {}),
      ...(s.summary !== undefined ? { summary: s.summary } : {}),
      ...(s.feedback !== undefined ? { feedback: s.feedback } : {}),
      ...(s.costUsd !== undefined ? { costUsd: s.costUsd } : {}),
    })),
  };
}

/**
 * The tickets, each with the stage of its instance's workflow: one still under
 * way before one that is done.
 */
export function withTicketStages(
  tickets: readonly TicketView[],
  instances: readonly InstanceView[],
): TicketView[] {
  return tickets.map((ticket) => {
    const stages = instances.flatMap((i) =>
      i.ticketId === ticket.id && i.workflow ? [i.workflow.stage] : [],
    );
    const stage = stages.find((s) => s !== 'done') ?? stages[0];
    return stage !== undefined ? { ...ticket, stage } : ticket;
  });
}

/** The instances' views, each with the workflow it follows. */
export function withWorkflows(
  views: readonly InstanceView[],
  workflows: readonly Workflow[],
): InstanceView[] {
  return views.map((view) => {
    const workflow = workflows.find((w) => w.instanceId === view.instanceId);
    if (!workflow) return view;
    const shown = { ...view, workflow: workflowView(workflow) };
    // A step waiting at its gate needs the user, unless the agent asks something itself.
    const waiting = workflow.steps.find((s) => s.state === 'waiting');
    if (!waiting || view.status.startsWith('needs-you')) return shown;
    const opened = workflow.events.filter((e) => e.stepId === waiting.id).at(-1)?.at;
    return {
      ...shown,
      status: 'needs-you:question',
      ...(opened !== undefined ? { since: opened } : {}),
    };
  });
}

function stepView(step: TemplateStep): TemplateStepView {
  return {
    id: step.id,
    kind: step.kind,
    mode: step.mode,
    ...(step.model !== undefined ? { model: step.model } : {}),
    ...(step.agent !== undefined ? { agent: step.agent } : {}),
    ...(step.title !== undefined ? { title: step.title } : {}),
    ...(step.prompt !== undefined ? { prompt: step.prompt } : {}),
  };
}

/** The shipped templates, then the user's. */
export function templateViews(own: readonly WorkflowTemplate[]): TemplateView[] {
  const view = (t: WorkflowTemplate, shipped: boolean): TemplateView => ({
    id: t.id,
    name: t.name,
    version: t.version,
    shipped,
    steps: t.steps.map(stepView),
    ...(t.description !== undefined ? { description: t.description } : {}),
    ...(t.projectId !== undefined ? { projectId: t.projectId } : {}),
  });
  return [...SHIPPED_TEMPLATES.map((t) => view(t, true)), ...own.map((t) => view(t, false))];
}

/** Applies an engine change to an instance's workflow; the refusal as a message. */
async function change(
  ctx: WorkflowActionContext,
  instanceId: string,
  apply: (workflow: Workflow) => Result<Workflow>,
): Promise<{ ok: true; value: Workflow } | { ok: false; error: Message }> {
  const result = await ctx.source.updateWorkflow(instanceId, apply);
  return result.ok ? result : refused(result.error);
}

const outcome = (result: { ok: true } | { ok: false; error: Message }): Outcome =>
  result.ok ? { ok: true } : { ok: false, error: result.error };

export async function setStepMode(
  ctx: WorkflowActionContext,
  instanceId: string,
  stepId: string,
  mode: string,
): Promise<Outcome> {
  if (!isStepMode(mode)) return gone();
  return outcome(
    await change(ctx, instanceId, (w) => {
      const changed = changeMode(w, stepId, mode, { by: 'user' }, ctx.now());
      return changed.ok ? { ok: true, value: changed.value.workflow } : changed;
    }),
  );
}

export async function setStepModel(
  ctx: WorkflowActionContext,
  instanceId: string,
  stepId: string,
  model: string,
): Promise<Outcome> {
  return outcome(
    await change(ctx, instanceId, (w) => {
      const changed = changeModel(w, stepId, model, { by: 'user' }, MODELS, ctx.now());
      return changed.ok ? { ok: true, value: changed.value.workflow } : changed;
    }),
  );
}

export async function skipWorkflowStep(
  ctx: WorkflowActionContext,
  instanceId: string,
  stepId: string,
): Promise<Outcome> {
  return outcome(await change(ctx, instanceId, (w) => skipStep(w, stepId, ctx.now())));
}

/**
 * The user's decision at a step's gate. `runNext`: the runner has something to
 * do (run a step, open the next gate, end the job and log it), so the window
 * starts it; nothing while another step waits.
 */
export async function decideStep(
  ctx: WorkflowActionContext,
  instanceId: string,
  stepId: string,
  decision: 'approve' | 'rework',
  comment?: string,
): Promise<{ ok: true; runNext: boolean } | { ok: false; error: Message }> {
  const result = await change(ctx, instanceId, (w) =>
    decideGate(
      w,
      stepId,
      { decision, ...(comment !== undefined ? { comment } : {}) },
      ctx.now(),
      MODELS,
    ),
  );
  if (!result.ok) return result;
  const next = nextAction(result.value).kind;
  return { ok: true, runNext: next === 'run' || next === 'gate' || next === 'finished' };
}

const isKind = (v: unknown): v is StepKind =>
  typeof v === 'string' && (STEP_KINDS as readonly string[]).includes(v);

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

/** A step from the window, with the permissions of its kind; undefined when it is not one. */
function cleanStep(raw: unknown): TemplateStep | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const v = raw as Record<string, unknown>;
  const id = text(v.id);
  const mode = typeof v.mode === 'string' && isStepMode(v.mode) ? v.mode : undefined;
  if (id === undefined || !isKind(v.kind) || mode === undefined) return undefined;
  const model = text(v.model) ?? defaultModel(v.kind);
  const agent = text(v.agent);
  const title = text(v.title);
  const prompt = text(v.prompt);
  return {
    id,
    kind: v.kind,
    mode,
    permissions: stepPermissions(v.kind),
    model,
    ...(agent !== undefined ? { agent } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

/**
 * Saves a template from the editor. An edited template keeps its id with its
 * version raised; a shipped one is saved as a new template. Workflows already
 * applied keep the copy they made.
 */
export async function saveTemplate(
  ctx: WorkflowActionContext,
  draft: TemplateDraft,
): Promise<{ ok: true; id: string } | { ok: false; error: Message }> {
  const raw = draft as unknown as Record<string, unknown>;
  const rawSteps: readonly unknown[] = Array.isArray(raw.steps) ? (raw.steps as unknown[]) : [];
  const steps = rawSteps.map(cleanStep);
  if (steps.some((s) => s === undefined)) return gone();
  const own = await ctx.source.templates();
  const edited = own.find((t) => t.id === text(raw.id));
  const description = text(raw.description);
  const projectId = text(raw.projectId);
  const template: WorkflowTemplate = {
    id: edited?.id ?? ctx.newId('tpl'),
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    version: (edited?.version ?? 0) + 1,
    steps: steps.filter((s): s is TemplateStep => s !== undefined),
    ...(description !== undefined ? { description } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
  };
  const checked = checkTemplate(template);
  if (!checked.ok) return refused(checked.error);
  const saved = await ctx.source.saveTemplate(template);
  return saved.ok ? { ok: true, id: template.id } : saved;
}

/** Saves an instance's workflow, as it is now, as a new template. */
export async function saveAsTemplate(
  ctx: WorkflowActionContext,
  instanceId: string,
  name: string,
): Promise<{ ok: true; id: string } | { ok: false; error: Message }> {
  const workflow = (await ctx.source.workflows()).find((w) => w.instanceId === instanceId);
  if (!workflow) return refused('This instance follows no workflow.');
  return saveTemplate(ctx, { name, steps: workflow.steps.map(stepView) });
}

const proposalList = (value: string | readonly string[] | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : [];

/**
 * The user approves a card of the analysis: its changes apply as the user's.
 * When one no longer can (its step ran meanwhile), nothing changes and the
 * card keeps waiting.
 */
export async function approveWorkflowCard(
  ctx: WorkflowActionContext,
  cardId: string,
): Promise<Outcome> {
  const card = (await ctx.source.cards()).find((c) => c.id === cardId);
  if (card?.kind !== 'workflow' || card.instanceId === undefined) return gone();
  const { proposal } = card;
  const changed = await change(ctx, card.instanceId, (w) =>
    applyProposals(
      w,
      {
        modes: proposalList(proposal.modes),
        models: proposalList(proposal.models),
        skip: proposalList(proposal.skip),
      },
      { models: MODELS, now: ctx.now() },
    ),
  );
  if (!changed.ok) return changed;
  return ctx.source.decideCard(cardId, 'approved', 'Applied to the workflow.');
}

/** Adds a suggested review before the delivery, as the user's choice. */
export async function addSuggestedReview(
  ctx: WorkflowActionContext,
  instanceId: string,
  review: string,
  language: Language,
): Promise<Outcome> {
  if (!isSuggestedReview(review)) return gone();
  const shape = reviewStep(review, language);
  const step: TemplateStep = {
    ...shape,
    mode: 'auto',
    permissions: stepPermissions(shape.kind),
    model: defaultModel(shape.kind),
  };
  return outcome(
    await change(ctx, instanceId, (w) => ({
      ok: true,
      value: addReviewStep(w, review, step, ctx.now()),
    })),
  );
}
