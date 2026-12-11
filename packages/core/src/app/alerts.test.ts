import { describe, expect, it } from 'vitest';

import type { SessionStatus } from '../agent/status.js';
import { nextAlerts, type AlertMemory } from './alerts.js';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

/** Feeds one status per second (a fake clock) and returns the seconds at which it alerted. */
function alertTimes(statuses: readonly SessionStatus[]): number[] {
  let memory: AlertMemory | undefined;
  const times: number[] = [];
  statuses.forEach((status, second) => {
    const result = nextAlerts(memory, [{ key: 'a', status: { status }, item: null }], at(second));
    memory = result.memory;
    if (result.alerts.length > 0) times.push(second);
  });
  return times;
}

const repeat = (status: SessionStatus, n: number): SessionStatus[] =>
  Array.from({ length: n }, () => status);

describe('nextAlerts', () => {
  it('alerts once, 5 s after entering "needs you"', () => {
    expect(alertTimes(['working', ...repeat('needs-you:permission', 10)])).toEqual([6]);
  });

  it('never alerts for what is already there at startup', () => {
    expect(alertTimes(repeat('needs-you:question', 10))).toEqual([]);
  });

  it('does not alert for a state left within 5 s', () => {
    const chained = ['working', ...repeat('needs-you:permission', 4), ...repeat('working', 5)];
    expect(alertTimes(chained as SessionStatus[])).toEqual([]);
  });

  it('alerts again on a new entry, and for each kind of wait', () => {
    const statuses = [
      'working',
      ...repeat('needs-you:permission', 6),
      ...repeat('working', 2),
      ...repeat('unread', 6),
      ...repeat('idle', 2),
      ...repeat('needs-you:permission', 6),
    ] as SessionStatus[];
    expect(alertTimes(statuses)).toEqual([6, 14, 22]);
  });

  it('does not alert for working, idle or ended', () => {
    expect(alertTimes(['unread', ...repeat('working', 6), ...repeat('idle', 6)])).toEqual([]);
    expect(alertTimes(['working', ...repeat('ended', 7)])).toEqual([]);
  });

  it('forgets sessions that left the list', () => {
    const first = nextAlerts(undefined, [{ key: 'a', status: { status: 'idle' }, item: 1 }], at(0));
    const second = nextAlerts(first.memory, [], at(1));
    expect([...second.memory.keys()]).toEqual([]);
  });
});
