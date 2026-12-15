import { describe, expect, it } from 'vitest';

import { launchSetsSpec } from '../store/collections.js';
import { checkLaunchSet, type LaunchTerminal } from './launch-set.js';

const DB: LaunchTerminal = { name: 'database', command: 'docker compose up db' };
const BACKEND: LaunchTerminal = {
  name: 'backend',
  command: 'npm run api',
  waitFor: { kind: 'port', port: 5432 },
};
const FRONTEND: LaunchTerminal = {
  name: 'frontend',
  command: 'npm run dev',
  waitFor: { kind: 'output', service: 'backend', pattern: 'listening on' },
};

describe('checkLaunchSet', () => {
  it('takes terminals that wait for a port or for the output of another of the set', () => {
    expect(checkLaunchSet([DB, BACKEND, FRONTEND])).toEqual([]);
  });

  it('names each problem by terminal, in order', () => {
    expect(
      checkLaunchSet([
        { name: ' ', command: 'x' },
        { name: 'api', command: '' },
        { name: 'api', command: 'y', waitFor: { kind: 'port', port: 70000 } },
        { name: 'web', command: 'z', waitFor: { kind: 'output', service: 'db', pattern: 'ok' } },
        { name: 'docs', command: 'w', waitFor: { kind: 'output', service: 'web', pattern: '(' } },
      ]),
    ).toEqual([
      { index: 0, code: 'name-missing' },
      { index: 1, code: 'command-missing' },
      { index: 2, code: 'name-repeated', params: { name: 'api' } },
      { index: 2, code: 'wait-port-invalid' },
      { index: 3, code: 'wait-terminal-unknown', params: { name: 'db' } },
      { index: 4, code: 'wait-pattern-invalid', params: { pattern: '(' } },
    ]);
  });

  it('refuses terminals that wait for each other, which would never start', () => {
    expect(
      checkLaunchSet([
        { name: 'a', command: 'x', waitFor: { kind: 'output', service: 'b', pattern: 'ok' } },
        { name: 'b', command: 'y', waitFor: { kind: 'output', service: 'a', pattern: 'ok' } },
        { name: 'c', command: 'z', waitFor: { kind: 'output', service: 'c', pattern: 'ok' } },
      ]),
    ).toEqual([
      { index: 0, code: 'wait-cycle', params: { name: 'a' } },
      { index: 1, code: 'wait-cycle', params: { name: 'b' } },
      { index: 2, code: 'wait-cycle', params: { name: 'c' } },
    ]);
  });
});

describe('launchSetsSpec', () => {
  it("keeps a project's terminals, and refuses a wait of no known kind", () => {
    const set = {
      projectId: 'p1',
      terminals: [DB, BACKEND, FRONTEND],
      updatedAt: '2026-01-01T00:00:00Z',
    };
    expect(launchSetsSpec.validate(set).ok).toBe(true);
    expect(
      launchSetsSpec.validate({
        ...set,
        terminals: [{ name: 'x', command: 'y', waitFor: { kind: 'time' } }],
      }).ok,
    ).toBe(false);
  });
});
