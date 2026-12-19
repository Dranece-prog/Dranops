import {
  HOST,
  instancesSpec,
  notesSpec,
  workflowsSpec,
  type Instance,
  type Note,
  type Workflow,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { run } from '../index.js';
import { testContext, type TestContext } from '../testing.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function refused(ctx: TestContext, ...argv: string[]): Promise<string> {
  ctx.errors.length = 0;
  expect(await run(argv, ctx)).not.toBe(0);
  return ctx.errors.join(' / ');
}

// The test clock is at 2026-01-01T00:00Z and days are UTC: yesterday is 2025-12-31.
const YESTERDAY = '2025-12-31';

const instance = (id: string, extra: Partial<Instance> = {}): Instance => ({
  id,
  projectIds: [],
  sessionIds: [],
  environment: HOST,
  cwd: '/w',
  state: 'active',
  createdAt: '2025-12-01T00:00:00.000Z',
  lastSeenAt: '2025-12-31T18:00:00.000Z',
  ...extra,
});

async function withYesterday(): Promise<TestContext> {
  const ctx = testContext({
    costLedgers: [
      {
        session: 's1',
        instance: 'dev',
        marks: [{ ts: `${YESTERDAY}T15:00:00.000Z`, costUsd: 0.5 }],
      },
    ],
  });
  await ctx.store.update(instancesSpec, () => [
    instance('dev', { ticket: { source: 'local', id: 'WEB-1' } }),
  ]);
  await ctx.store.update(workflowsSpec, (): Workflow[] => [
    {
      instanceId: 'dev',
      steps: [
        {
          id: 'plan',
          kind: 'plan',
          mode: 'human',
          state: 'waiting',
          permissions: { access: 'read' },
          modeBy: 'template',
          modelBy: 'template',
          runs: 1,
        },
      ],
      events: [
        {
          at: `${YESTERDAY}T14:00:00.000Z`,
          by: 'agent',
          stepId: 'plan',
          kind: 'report',
          value: 'done',
        },
      ],
    },
  ]);
  await ctx.store.update(notesSpec, (): Note[] => [
    {
      id: 'n1',
      createdAt: `${YESTERDAY}T14:30:00.000Z`,
      text: 'Found the cause in the cache.\nMore below.',
      author: 'agent',
      instanceId: 'dev',
    },
  ]);
  return ctx;
}

describe('journal', () => {
  it("tells yesterday's work and what waits today, without anything typed", async () => {
    const ctx = await withYesterday();
    expect(await ok(ctx, 'journal')).toEqual([
      'Done yesterday, 2025-12-31:',
      '  WEB-1: reported plan (done); note: Found the cause in the cache.; $0.50',
      'Waiting today, 2026-01-01:',
      '  WEB-1 waits at the gate of plan',
      'Entries of 2026-01-01: none',
    ]);
  });

  it('adds reminders and meetings, ticks them off, and carries an old one over', async () => {
    const ctx = testContext();
    expect(
      await ok(ctx, 'journal', 'add', 'Call', 'the', 'supplier', '--day', '2025-12-30'),
    ).toEqual(['Added a reminder for 2025-12-30: Call the supplier (id-1)']);
    expect(await ok(ctx, 'journal', 'add', 'Team review', '--meeting')).toEqual([
      'Added a meeting for 2026-01-01: Team review (id-2)',
    ]);
    expect(await ok(ctx, 'journal')).toEqual([
      'Done yesterday, 2025-12-31: nothing recorded',
      'Waiting today, 2026-01-01:',
      '  Reminder of 2025-12-30, not ticked off: Call the supplier (id-1)',
      'Entries of 2026-01-01:',
      '  [ ] meeting: Team review (id-2)',
    ]);
    expect(await ok(ctx, 'journal', 'done', 'id-2')).toEqual(['Ticked off: Team review']);
    expect((await ok(ctx, 'journal')).at(-1)).toBe('  [x] meeting: Team review (id-2)');
  });

  it('shows another day, without what waits: that is known for today only', async () => {
    const ctx = await withYesterday();
    expect(await ok(ctx, 'journal', '--day', YESTERDAY)).toEqual([
      'Done on 2025-12-31:',
      '  WEB-1: reported plan (done); note: Found the cause in the cache.; $0.50',
      'Entries of 2025-12-31: none',
    ]);
  });

  it('refuses an empty entry, a day that is not one, and an unknown entry', async () => {
    const ctx = testContext();
    expect(await refused(ctx, 'journal', 'add', '--day', '2026-01-02')).toContain(
      'A journal entry needs a text.',
    );
    expect(await refused(ctx, 'journal', '--day', 'tomorrow')).toContain(
      'Not a day: tomorrow. Use YYYY-MM-DD.',
    );
    expect(await refused(ctx, 'journal', 'done', 'nope')).toContain('No journal entry nope.');
  });
});
