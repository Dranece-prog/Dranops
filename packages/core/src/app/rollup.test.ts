import { describe, expect, it } from 'vitest';

import type { StepKind, StepMode, StepState, Workflow, WorkflowStep } from '../domain/workflow.js';
import { rollUp, type ChildState } from './rollup.js';

const step = (
  id: StepKind,
  state: StepState,
  mode: StepMode = 'auto',
  extra: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  id,
  kind: id,
  mode,
  state,
  permissions: { access: 'read' },
  modeBy: 'template',
  modelBy: 'template',
  runs: state === 'pending' ? 0 : 1,
  ...extra,
});

const flow = (...steps: WorkflowStep[]): Workflow => ({ instanceId: 'x', steps, events: [] });

const child = (n: number, extra: Partial<ChildState> = {}): ChildState => ({
  instanceId: `i${String(n)}`,
  ticket: `SHOP-${String(n)}`,
  state: 'active',
  status: 'idle',
  ...extra,
});

describe('rollUp', () => {
  it('needs nothing from the user while its children work', () => {
    const up = rollUp([
      child(1, { status: 'working' }),
      child(2, { status: 'ended', workflow: flow(step('analysis', 'running')) }),
    ]);
    expect(up.status).toBe('working');
    expect(up.needsYou).toEqual([]);
    expect(up.children.map((c) => c.standing)).toEqual(['working', 'working']);
  });

  it('needs the user when one child does, and names it', () => {
    const up = rollUp([
      child(1, { status: 'working' }),
      child(2, { status: 'needs-you:permission' }),
    ]);
    expect(up.status).toBe('needs-you');
    expect(up.needsYou).toEqual([
      { instanceId: 'i2', ticket: 'SHOP-2', standing: 'needs-you', why: 'permission' },
    ]);
  });

  it('names every child that needs the user, in the order the master holds them', () => {
    const up = rollUp([
      child(1, { status: 'needs-you:question' }),
      child(2, { status: 'working' }),
      child(3, {
        status: 'ended',
        workflow: flow(step('analysis', 'done'), step('plan', 'waiting', 'human')),
      }),
      child(4, { status: 'blocked' }),
    ]);
    expect(up.needsYou.map((c) => [c.ticket, c.why, c.step])).toEqual([
      ['SHOP-1', 'question', undefined],
      ['SHOP-3', 'gate', 'plan'],
      ['SHOP-4', 'blocked', undefined],
    ]);
  });

  it('counts a child whose workflow stopped on a failed step as needing the user', () => {
    const up = rollUp([
      child(1, {
        status: 'ended',
        workflow: flow(step('analysis', 'done'), step('implementation', 'failed', 'auto')),
      }),
    ]);
    expect(up.needsYou).toEqual([
      {
        instanceId: 'i1',
        ticket: 'SHOP-1',
        standing: 'needs-you',
        why: 'stopped',
        step: 'implementation',
      },
    ]);
  });

  it('counts a child whose next step nothing runs as needing the user, and names the step', () => {
    const next = flow(step('analysis', 'done'), step('implementation', 'pending'));
    // Between two steps, the session that ended is about to be followed by the next.
    expect(rollUp([child(1, { status: 'ended', workflow: next })]).status).toBe('working');
    const up = rollUp([child(1, { status: 'ended', paused: true, workflow: next })]);
    expect(up.needsYou).toEqual([
      {
        instanceId: 'i1',
        ticket: 'SHOP-1',
        standing: 'needs-you',
        why: 'paused',
        step: 'implementation',
      },
    ]);
    // A step that runs, a gate and a finished workflow say what they said.
    const stands = (workflow: Workflow) =>
      rollUp([child(1, { status: 'ended', paused: true, workflow })]).children[0];
    expect(stands(flow(step('analysis', 'running')))?.standing).toBe('working');
    expect(stands(flow(step('plan', 'waiting', 'human')))?.why).toBe('gate');
    expect(stands(flow(step('analysis', 'done')))?.standing).toBe('done');
  });

  it('puts what the session asks before where its workflow stands', () => {
    const up = rollUp([
      child(1, { status: 'needs-you:interrupted', workflow: flow(step('analysis', 'running')) }),
    ]);
    expect(up.needsYou.map((c) => c.why)).toEqual(['interrupted']);
  });

  it('no longer needs the user for a child that ends, and is done once all have', () => {
    const working = rollUp([
      child(1, { status: 'ended', workflow: flow(step('analysis', 'done')) }),
      child(2, { status: 'needs-you:question' }),
    ]);
    expect(working.children.map((c) => c.standing)).toEqual(['done', 'needs-you']);
    const ended = rollUp([
      child(1, { status: 'ended', workflow: flow(step('analysis', 'done')) }),
      child(2, { status: 'ended' }),
    ]);
    expect(ended.status).toBe('done');
    expect(ended.needsYou).toEqual([]);
  });

  it('leaves out an archived child, whatever its session last said', () => {
    const up = rollUp([
      child(1, { state: 'archived', status: 'needs-you:question' }),
      child(2, { status: 'ended' }),
    ]);
    expect(up.children.map((c) => c.standing)).toEqual(['archived', 'done']);
    expect(up.needsYou).toEqual([]);
    expect(up.status).toBe('done');
  });

  it('counts a sleeping child as idle: it waits to be woken, without needing the user', () => {
    const up = rollUp([child(1, { state: 'sleeping', status: 'sleeping' }), child(2)]);
    expect(up.children.map((c) => c.standing)).toEqual(['idle', 'idle']);
    expect(up.status).toBe('idle');
  });

  it('is idle without children', () => {
    expect(rollUp([])).toEqual({ status: 'idle', children: [], needsYou: [] });
  });
});
