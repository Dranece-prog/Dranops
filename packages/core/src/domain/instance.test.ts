import { describe, expect, it } from 'vitest';

import { HOST } from './environment.js';
import {
  canForget,
  currentSessionId,
  transition,
  withSession,
  type Instance,
  type InstanceAction,
  type InstanceState,
} from './instance.js';

const NOW = '2026-01-02T00:00:00.000Z';

function instance(state: InstanceState, sessionIds: string[] = ['s1']): Instance {
  return {
    id: 'i1',
    projectIds: ['p1'],
    sessionIds,
    environment: HOST,
    cwd: 'C:\\work\\app',
    state,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('instance lifecycle', () => {
  it.each<[InstanceState, InstanceAction, InstanceState]>([
    ['active', 'sleep', 'sleeping'],
    ['active', 'archive', 'archived'],
    ['active', 'resume', 'active'],
    ['sleeping', 'resume', 'active'],
    ['sleeping', 'archive', 'archived'],
    ['archived', 'resume', 'active'],
  ])('%s --%s--> %s when its session is not running', (from, action, to) => {
    const result = transition(instance(from), action, { running: false, now: NOW });
    expect(result).toEqual({ ok: true, value: { ...instance(from), state: to, lastSeenAt: NOW } });
  });

  it.each<[InstanceState, InstanceAction, boolean, string]>([
    ['active', 'resume', true, 'Its session is already running.'],
    ['active', 'sleep', true, 'Its session is still running: close it first.'],
    ['active', 'archive', true, 'Its session is still running: close it first.'],
    ['sleeping', 'sleep', false, 'It is already sleeping.'],
    ['archived', 'sleep', false, 'It is archived: resume it instead.'],
    ['archived', 'archive', false, 'It is already archived.'],
  ])('refuses %s --%s-- (running: %s) with a reason', (from, action, running, reason) => {
    expect(transition(instance(from), action, { running, now: NOW })).toEqual({
      ok: false,
      error: reason,
    });
  });

  it('cannot resume an instance that never got a session', () => {
    expect(transition(instance('sleeping', []), 'resume', { running: false, now: NOW })).toEqual({
      ok: false,
      error: 'It has no session to resume.',
    });
  });

  it('forgets only an instance whose session is not running', () => {
    expect(canForget(instance('active'), false)).toEqual({ ok: true, value: true });
    expect(canForget(instance('active'), true).ok).toBe(false);
  });

  it('follows a conversation that moved to a new session id', () => {
    const moved = withSession(instance('active'), 's2', NOW);
    expect(moved.sessionIds).toEqual(['s1', 's2']);
    expect(currentSessionId(moved)).toBe('s2');
    expect(withSession(moved, 's2', NOW)).toBe(moved);
  });
});
