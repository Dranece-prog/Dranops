// What a master shows of its children: which need the user and why, which
// work, which are done. A master does not run its children's steps; it reads
// where each one stands, its session first, then its workflow.

import type { SessionStatus } from '../agent/status.js';
import type { InstanceState } from '../domain/instance.js';
import type { Workflow } from '../domain/workflow.js';
import { nextAction } from './workflow.js';

/** A child of a master, as the overview reads it. */
export interface ChildState {
  readonly instanceId: string;
  readonly ticket?: string;
  readonly state: InstanceState;
  readonly status: SessionStatus;
  readonly workflow?: Workflow;
  /**
   * No session has run for it for a while: a step left to run is not about
   * to start by itself, as it is between two steps.
   */
  readonly paused?: boolean;
}

/**
 * Why a child needs the user: its session asks (a permission, a question, an
 * interrupted turn, a failure), its workflow waits at a gate, a step failed
 * for good, or nothing runs the step that comes next.
 */
export type ChildNeed =
  'permission' | 'question' | 'interrupted' | 'blocked' | 'gate' | 'stopped' | 'paused';

export type ChildStanding = 'needs-you' | 'working' | 'idle' | 'done' | 'archived';

export interface ChildRollup {
  readonly instanceId: string;
  readonly ticket?: string;
  readonly standing: ChildStanding;
  readonly why?: ChildNeed;
  /** The step at a gate, or stopped. */
  readonly step?: string;
}

export interface Rollup {
  /** `needs-you` when any child does; `done` once every child not archived is. */
  readonly status: 'needs-you' | 'working' | 'idle' | 'done';
  readonly children: readonly ChildRollup[];
  /** The children that need the user, in the master's order. */
  readonly needsYou: readonly ChildRollup[];
}

const SESSION_NEEDS: Partial<Record<SessionStatus, ChildNeed>> = {
  'needs-you:permission': 'permission',
  'needs-you:question': 'question',
  'needs-you:interrupted': 'interrupted',
  blocked: 'blocked',
};

function standing(child: ChildState): Omit<ChildRollup, 'instanceId' | 'ticket'> {
  if (child.state === 'archived') return { standing: 'archived' };
  if (child.state === 'sleeping') return { standing: 'idle' };
  const asks = SESSION_NEEDS[child.status];
  if (asks !== undefined) return { standing: 'needs-you', why: asks };
  if (child.workflow !== undefined) {
    const next = nextAction(child.workflow);
    switch (next.kind) {
      case 'gate':
        return { standing: 'needs-you', why: 'gate', step: next.step.id };
      case 'stopped':
        return { standing: 'needs-you', why: 'stopped', step: next.step.id };
      case 'wait':
        return next.step.state === 'waiting'
          ? { standing: 'needs-you', why: 'gate', step: next.step.id }
          : { standing: 'working' };
      case 'run':
        return child.paused === true
          ? { standing: 'needs-you', why: 'paused', step: next.step.id }
          : { standing: 'working' };
      case 'finished':
        return { standing: 'done' };
    }
  }
  if (child.status === 'working') return { standing: 'working' };
  if (child.status === 'ended') return { standing: 'done' };
  return { standing: 'idle' };
}

export function rollUp(children: readonly ChildState[]): Rollup {
  const rolled = children.map((child): ChildRollup => ({
    instanceId: child.instanceId,
    ...(child.ticket !== undefined ? { ticket: child.ticket } : {}),
    ...standing(child),
  }));
  const needsYou = rolled.filter((c) => c.standing === 'needs-you');
  const live = rolled.filter((c) => c.standing !== 'archived');
  const status: Rollup['status'] =
    needsYou.length > 0
      ? 'needs-you'
      : live.some((c) => c.standing === 'working')
        ? 'working'
        : live.length > 0 && live.every((c) => c.standing === 'done')
          ? 'done'
          : 'idle';
  return { status, children: rolled, needsYou };
}
