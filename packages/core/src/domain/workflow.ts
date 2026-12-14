import { fail, ok, type Result } from '../result.js';
import type { JobScope } from './scope.js';

/** What a step does; `custom` carries its own prompt. */
export const STEP_KINDS = [
  'analysis',
  'plan',
  'implementation',
  'unit-tests',
  'review',
  'security-review',
  'manual-test',
  'delivery',
  'custom',
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** `auto` runs without a click; `human` stops at a gate the user decides. */
export const STEP_MODES = ['auto', 'human'] as const;
export type StepMode = (typeof STEP_MODES)[number];

export function isStepMode(value: string): value is StepMode {
  return (STEP_MODES as readonly string[]).includes(value);
}

export const STEP_STATES = ['pending', 'running', 'waiting', 'done', 'skipped', 'failed'] as const;
export type StepState = (typeof STEP_STATES)[number];

/** What a step may change without asking: nothing, or the files of its folder. */
export const ACCESS_LEVELS = ['read', 'edit'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** The permissions a step runs with, set at launch through the agent CLI. */
export interface StepPermissions {
  readonly access: AccessLevel;
  /** More tools allowed without a question, in the agent CLI's own syntax. */
  readonly allow?: readonly string[];
}

/** Who set a step's mode or model, which decides who may change it next. */
export const CHANGE_AUTHORS = ['template', 'user', 'analysis', 'agent', 'engine'] as const;
export type ChangeAuthor = (typeof CHANGE_AUTHORS)[number];

/** A step as a template holds it. */
export interface TemplateStep {
  /** Its name, unique in the workflow. */
  readonly id: string;
  readonly kind: StepKind;
  readonly mode: StepMode;
  readonly permissions: StepPermissions;
  /** The agent it runs as; absent, the session's own. */
  readonly agent?: string;
  /** The model it runs on, in the agent CLI's names; absent, the session's own. */
  readonly model?: string;
  /** A custom step's title and prompt. */
  readonly title?: string;
  readonly prompt?: string;
}

/** A step of an instance's workflow, with where it is. */
export interface WorkflowStep extends TemplateStep {
  readonly state: StepState;
  readonly modeBy: ChangeAuthor;
  readonly modelBy: ChangeAuthor;
  /** How many times it ran, this one included. */
  readonly runs: number;
  /** What to work from on its next run: a rework's comment or the failure. */
  readonly feedback?: string;
  /** Its last report. */
  readonly summary?: string;
  /** The user let a step gated before it run (the delivery). */
  readonly approved?: boolean;
  /** What its runs cost so far, in US dollars, from the status line's figures. */
  readonly costUsd?: number;
  /** Permission requests its runs still met: its permissions may be too narrow. */
  readonly permissionRequests?: number;
  /** The process that started its last run: a running step whose runner is gone runs again. */
  readonly runner?: number;
}

export const WORKFLOW_EVENT_KINDS = ['run', 'report', 'gate', 'mode', 'model', 'skip'] as const;
export type WorkflowEventKind = (typeof WORKFLOW_EVENT_KINDS)[number];

/** One thing that happened to a step, with who did it and why. */
export interface WorkflowEvent {
  readonly at: string;
  readonly by: ChangeAuthor;
  readonly stepId: string;
  readonly kind: WorkflowEventKind;
  /** The model run, the report's outcome, the gate's decision, the new mode or model. */
  readonly value: string;
  readonly reason?: string;
}

/** The extra reviews a change may call for. */
export const SUGGESTED_REVIEWS = ['security', 'performance', 'dead-code'] as const;
export type SuggestedReview = (typeof SUGGESTED_REVIEWS)[number];

export function isSuggestedReview(value: string): value is SuggestedReview {
  return (SUGGESTED_REVIEWS as readonly string[]).includes(value);
}

/** A review suggested for the change, and whether the user added it. */
export interface WorkflowSuggestion {
  readonly review: SuggestedReview;
  readonly reason: string;
  readonly followed: boolean;
}

/** The workflow an instance follows: a copy of a template, then its own life. */
export interface Workflow {
  readonly instanceId: string;
  readonly template?: { readonly id: string; readonly name: string; readonly version: number };
  readonly steps: readonly WorkflowStep[];
  readonly events: readonly WorkflowEvent[];
  /** Reviews suggested for the change so far. */
  readonly suggestions?: readonly WorkflowSuggestion[];
  /** The part of the work the job does, when not all of it: it shapes what its steps are asked. */
  readonly scope?: Exclude<JobScope, 'full'>;
  /** The effort chosen for the job: each step is a process of its own, which gets it again. */
  readonly effort?: string;
  /** When the finished job was written to the run log: once. */
  readonly loggedAt?: string;
}

/** A named, saved workflow, global or for one project. */
export interface WorkflowTemplate {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** Absent: for every project. */
  readonly projectId?: string;
  /** Raised at each edit; a workflow records the version it copied. */
  readonly version: number;
  readonly steps: readonly TemplateStep[];
}

/** Whether a template can run, or why not. */
export function checkTemplate(template: WorkflowTemplate): Result<true> {
  if (template.name.trim() === '') return fail('A template needs a name.');
  if (template.steps.length === 0) return fail('A workflow needs at least one step.');
  const seen = new Set<string>();
  for (const step of template.steps) {
    if (seen.has(step.id))
      return fail(`Two steps are named ${step.id}: each step needs its own name.`);
    seen.add(step.id);
    if (step.kind === 'custom' && (step.prompt ?? '').trim() === '') {
      return fail(`The custom step ${step.id} needs its prompt.`);
    }
    if (step.kind === 'manual-test' && step.mode !== 'human') {
      return fail(`The step ${step.id} is a manual test, done by the user: its mode is human.`);
    }
  }
  return ok(true);
}
