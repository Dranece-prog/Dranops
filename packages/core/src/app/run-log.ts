// One line of the run log per finished job: how long it took and cost, the
// steps with their final modes and models, the models proposed and raised,
// the gates and the escalations, and the review suggestions. Local only: it
// lets the user and the templates learn from what happened.

import type { Workflow } from '../domain/workflow.js';

export interface RunLogEntry {
  readonly instanceId: string;
  readonly ticket?: string;
  readonly template?: { readonly id: string; readonly version: number };
  /** `finished`: every step ran or was skipped; `stopped`: a step failed. */
  readonly outcome: 'finished' | 'stopped';
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
  /** What the steps cost together. */
  readonly costUsd?: number;
  readonly steps: readonly {
    readonly id: string;
    readonly kind: string;
    readonly mode: string;
    readonly model?: string;
    readonly state: string;
    readonly runs: number;
    readonly costUsd?: number;
    /** Permission requests the step still met: its permissions may be too narrow. */
    readonly permissionRequests?: number;
  }[];
  readonly modelChanges: readonly {
    readonly step: string;
    readonly by: string;
    readonly model: string;
    readonly reason?: string;
  }[];
  readonly gates: readonly {
    readonly step: string;
    readonly decision: string;
    readonly comment?: string;
  }[];
  readonly escalations: readonly { readonly step: string; readonly reason?: string }[];
  readonly suggestions?: { readonly made: readonly string[]; readonly followed: readonly string[] };
}

export function runLogEntry(
  workflow: Workflow,
  end: {
    readonly ticket?: string;
    readonly outcome: RunLogEntry['outcome'];
    readonly endedAt: string;
    readonly costUsd?: number;
    readonly suggestions?: RunLogEntry['suggestions'];
  },
): RunLogEntry {
  const startedAt = workflow.events[0]?.at ?? end.endedAt;
  const reason = (r: string | undefined) => (r !== undefined ? { reason: r } : {});
  return {
    instanceId: workflow.instanceId,
    ...(end.ticket !== undefined ? { ticket: end.ticket } : {}),
    ...(workflow.template
      ? { template: { id: workflow.template.id, version: workflow.template.version } }
      : {}),
    outcome: end.outcome,
    startedAt,
    endedAt: end.endedAt,
    durationMs: Math.max(0, Date.parse(end.endedAt) - Date.parse(startedAt)),
    ...(end.costUsd !== undefined ? { costUsd: end.costUsd } : {}),
    steps: workflow.steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      mode: s.mode,
      ...(s.model !== undefined ? { model: s.model } : {}),
      state: s.state,
      runs: s.runs,
      ...(s.costUsd !== undefined ? { costUsd: s.costUsd } : {}),
      ...(s.permissionRequests !== undefined ? { permissionRequests: s.permissionRequests } : {}),
    })),
    modelChanges: workflow.events
      .filter((e) => e.kind === 'model')
      .map((e) => ({ step: e.stepId, by: e.by, model: e.value, ...reason(e.reason) })),
    gates: workflow.events
      .filter((e) => e.kind === 'gate' && e.by === 'user')
      .map((e) => ({
        step: e.stepId,
        decision: e.value,
        ...(e.reason !== undefined ? { comment: e.reason } : {}),
      })),
    escalations: workflow.events
      .filter((e) => e.kind === 'mode' && e.by === 'agent' && e.value === 'human')
      .map((e) => ({ step: e.stepId, ...reason(e.reason) })),
    ...(end.suggestions !== undefined ? { suggestions: end.suggestions } : {}),
  };
}
