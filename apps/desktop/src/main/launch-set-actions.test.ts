import type { LaunchSet } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { saveLaunchSet } from './launch-set-actions.js';

const NOW = '2026-01-01T10:00:00.000Z';

function setup(stored: LaunchSet[] = []) {
  let sets = stored;
  const ctx = {
    projects: () => Promise.resolve([{ id: 'p1', key: 'WEB' }]),
    write: (apply: (items: readonly LaunchSet[]) => LaunchSet[]) => {
      sets = apply(sets);
      return Promise.resolve({ ok: true as const });
    },
    now: () => NOW,
  };
  return { ctx, sets: () => sets };
}

describe('saveLaunchSet', () => {
  it("saves a project's terminals, replacing the ones it had", async () => {
    const t = setup([
      { projectId: 'p1', terminals: [{ name: 'old', command: 'x' }], updatedAt: 'then' },
    ]);
    expect(
      await saveLaunchSet(t.ctx, 'web', [
        { name: ' database ', command: ' docker compose up db ' },
        { name: 'backend', command: 'npm run api', waitFor: { kind: 'port', port: 5432 } },
      ]),
    ).toEqual({ ok: true });
    expect(t.sets()).toEqual([
      {
        projectId: 'p1',
        terminals: [
          { name: 'database', command: 'docker compose up db' },
          { name: 'backend', command: 'npm run api', waitFor: { kind: 'port', port: 5432 } },
        ],
        updatedAt: NOW,
      },
    ]);
  });

  it('removes the set when no terminal is left', async () => {
    const t = setup([
      { projectId: 'p1', terminals: [{ name: 'a', command: 'x' }], updatedAt: 'then' },
    ]);
    expect(await saveLaunchSet(t.ctx, 'WEB', [])).toEqual({ ok: true });
    expect(t.sets()).toEqual([]);
  });

  it('says what is wrong, terminal by terminal, and saves nothing', async () => {
    const t = setup();
    expect(
      await saveLaunchSet(t.ctx, 'WEB', [
        { name: 'api', command: '' },
        { name: 'web', command: 'y', waitFor: { kind: 'output', service: 'db', pattern: 'ok' } },
        'not a terminal',
      ]),
    ).toEqual({
      ok: false,
      problems: [
        { index: 0, message: { key: 'launch-problem.command-missing' } },
        {
          index: 1,
          message: { key: 'launch-problem.wait-terminal-unknown', params: { name: 'db' } },
        },
        { index: 2, message: { key: 'launch-problem.name-missing' } },
        { index: 2, message: { key: 'launch-problem.command-missing' } },
      ],
    });
    expect(t.sets()).toEqual([]);
  });

  it('refuses a project it does not know', async () => {
    const t = setup();
    expect(await saveLaunchSet(t.ctx, 'NOPE', [])).toEqual({
      ok: false,
      error: { key: 'error.no-project', params: { key: 'NOPE' } },
    });
  });
});
