import { describe, expect, it } from 'vitest';

import type { Workflow } from '../domain/workflow.js';
import { runLogEntry } from './run-log.js';

const step = (id: string, extra: Partial<Workflow['steps'][number]> = {}) => ({
  id,
  kind: id as Workflow['steps'][number]['kind'],
  mode: 'auto' as const,
  permissions: { access: 'read' as const },
  model: 'sonnet',
  state: 'done' as const,
  modeBy: 'template' as const,
  modelBy: 'template' as const,
  runs: 1,
  ...extra,
});

const WORKFLOW: Workflow = {
  instanceId: 'inst-1',
  template: { id: 'shipped-standard', name: 'Standard', version: 2 },
  steps: [
    step('analysis', { model: 'opus' }),
    step('implementation', { model: 'opus', modelBy: 'engine', runs: 2 }),
    step('review', { mode: 'human', modeBy: 'agent', model: 'opus' }),
    step('delivery', { mode: 'human', state: 'skipped', runs: 0 }),
  ],
  events: [
    { at: '2026-01-01T10:00:00.000Z', by: 'engine', stepId: 'analysis', kind: 'run', value: '1' },
    {
      at: '2026-01-01T10:05:00.000Z',
      by: 'analysis',
      stepId: 'implementation',
      kind: 'model',
      value: 'opus',
      reason: 'shared state',
    },
    {
      at: '2026-01-01T10:06:00.000Z',
      by: 'analysis',
      stepId: 'delivery',
      kind: 'mode',
      value: 'auto',
      reason: 'proposed',
    },
    {
      at: '2026-01-01T10:20:00.000Z',
      by: 'engine',
      stepId: 'implementation',
      kind: 'model',
      value: 'fable',
      reason: 'Tests fail.',
    },
    {
      at: '2026-01-01T10:30:00.000Z',
      by: 'agent',
      stepId: 'review',
      kind: 'mode',
      value: 'human',
      reason: 'It changes the login.',
    },
    {
      at: '2026-01-01T10:40:00.000Z',
      by: 'user',
      stepId: 'review',
      kind: 'gate',
      value: 'rework',
      reason: 'Per address too.',
    },
    {
      at: '2026-01-01T10:50:00.000Z',
      by: 'user',
      stepId: 'review',
      kind: 'gate',
      value: 'approve',
    },
    {
      at: '2026-01-01T10:51:00.000Z',
      by: 'user',
      stepId: 'delivery',
      kind: 'skip',
      value: 'skipped',
    },
  ],
};

describe('runLogEntry', () => {
  it('sums up a finished job: its steps, models, gates and escalations', () => {
    expect(
      runLogEntry(WORKFLOW, {
        ticket: 'API-1',
        outcome: 'finished',
        endedAt: '2026-01-01T11:00:00.000Z',
        costUsd: 2.5,
        suggestions: { made: ['security-review'], followed: [] },
      }),
    ).toEqual({
      instanceId: 'inst-1',
      ticket: 'API-1',
      template: { id: 'shipped-standard', version: 2 },
      outcome: 'finished',
      startedAt: '2026-01-01T10:00:00.000Z',
      endedAt: '2026-01-01T11:00:00.000Z',
      durationMs: 3_600_000,
      costUsd: 2.5,
      steps: [
        { id: 'analysis', kind: 'analysis', mode: 'auto', model: 'opus', state: 'done', runs: 1 },
        {
          id: 'implementation',
          kind: 'implementation',
          mode: 'auto',
          model: 'opus',
          state: 'done',
          runs: 2,
        },
        { id: 'review', kind: 'review', mode: 'human', model: 'opus', state: 'done', runs: 1 },
        {
          id: 'delivery',
          kind: 'delivery',
          mode: 'human',
          model: 'sonnet',
          state: 'skipped',
          runs: 0,
        },
      ],
      modelChanges: [
        { step: 'implementation', by: 'analysis', model: 'opus', reason: 'shared state' },
        { step: 'implementation', by: 'engine', model: 'fable', reason: 'Tests fail.' },
      ],
      gates: [
        { step: 'review', decision: 'rework', comment: 'Per address too.' },
        { step: 'review', decision: 'approve' },
      ],
      escalations: [{ step: 'review', reason: 'It changes the login.' }],
      suggestions: { made: ['security-review'], followed: [] },
    });
  });

  it('starts at the first event, and leaves out the cost when unknown', () => {
    const entry = runLogEntry(
      { ...WORKFLOW, events: [] },
      { outcome: 'stopped', endedAt: '2026-01-01T11:00:00.000Z' },
    );
    expect(entry).not.toHaveProperty('costUsd');
    expect(entry).not.toHaveProperty('ticket');
    expect(entry).toMatchObject({ startedAt: '2026-01-01T11:00:00.000Z', durationMs: 0 });
  });
});

describe('the steps of the run log', () => {
  it('carry what each step cost and the permission requests it met', () => {
    const steps = WORKFLOW.steps.map((s) =>
      s.id === 'implementation' ? { ...s, costUsd: 1.25, permissionRequests: 2 } : s,
    );
    const entry = runLogEntry(
      { ...WORKFLOW, steps },
      { outcome: 'finished', endedAt: '2026-01-01T11:00:00.000Z' },
    );
    expect(entry.steps[1]).toMatchObject({ costUsd: 1.25, permissionRequests: 2 });
    expect(entry.steps[0]).not.toHaveProperty('costUsd');
    expect(entry.steps[0]).not.toHaveProperty('permissionRequests');
  });
});
