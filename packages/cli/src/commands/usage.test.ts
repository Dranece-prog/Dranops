import {
  HOST,
  instancesSpec,
  type CostLedger,
  type Instance,
  type SessionFacts,
  type StatusFile,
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

const NOW = '2026-01-01T00:00:00.000Z';
const NOW_S = Date.parse(NOW) / 1000;
const ago = (seconds: number): string => new Date(Date.parse(NOW) - seconds * 1000).toISOString();

const reading = (
  session: string,
  seconds: number,
  extra: Partial<StatusFile> = {},
): StatusFile => ({
  session,
  ts: ago(seconds),
  ...extra,
});

describe('usage', () => {
  it('shows each quota window with its reset and the age of the reading', async () => {
    const ctx = testContext({
      statusFiles: {
        a: reading('a', 30, {
          fiveHour: { used: 0, resetsAt: NOW_S + 3 * 3600 + 20 * 60 },
          sevenDay: { used: 39, resetsAt: NOW_S + 2 * 86400 + 3 * 3600 },
        }),
      },
    });
    expect(await ok(ctx, 'usage')).toEqual([
      '5-hour window  0% used, resets in 3h 20m (reading 30s ago)',
      '7-day window   39% used, resets in 2d 3h (reading 30s ago)',
    ]);
  });

  it('says when a reading is old, and when a window has reset since', async () => {
    const ctx = testContext({
      statusFiles: {
        a: reading('a', 7200, {
          fiveHour: { used: 80, resetsAt: NOW_S - 600 },
          sevenDay: { used: 50, resetsAt: NOW_S + 5 * 3600 },
        }),
      },
    });
    expect(await ok(ctx, 'usage')).toEqual([
      '5-hour window  reset since the last reading (2h ago): usage not known',
      '7-day window   50% used, resets in 5h (reading 2h ago, may be out of date)',
    ]);
  });

  it('takes each window from the newest reading, and copes with a missing reset time', async () => {
    const ctx = testContext({
      statusFiles: {
        old: reading('old', 3600, {
          fiveHour: { used: 90, resetsAt: NOW_S + 60 },
          sevenDay: { used: 20 },
        }),
        new: reading('new', 60, { fiveHour: { used: 10, resetsAt: NOW_S + 45 * 60 } }),
      },
    });
    expect(await ok(ctx, 'usage')).toEqual([
      '5-hour window  10% used, resets in 45m (reading 1m ago)',
      '7-day window   20% used (reading 1h ago, may be out of date)',
    ]);
  });

  it('says where the figures come from when there are none', async () => {
    const ctx = testContext({ statusFiles: { a: reading('a', 10, { costUsd: 1 }) } });
    expect(await ok(ctx, 'usage')).toEqual([
      'No usage figures yet. Quotas are read from sessions started with Dranops, while they run.',
    ]);
  });
});

describe('sessions: cost and context', () => {
  const session = (id: string): SessionFacts => ({
    sessionId: id,
    environment: HOST,
    alive: true,
    midTurn: false,
  });

  it('adds COST and CTX columns once a session has figures', async () => {
    const ctx = testContext({
      sessions: [session('with-figures'), session('without')],
      statusFiles: {
        'with-figures': reading('with-figures', 20, { costUsd: 0.2067832, contextPercent: 12 }),
      },
    });
    const [header, ...rows] = await ok(ctx, 'sessions');
    expect(header).toMatch(/^STATUS\s+PROJECT\s+COST\s+CTX\s+AGE\s+SESSION/);
    expect(rows.find((r) => r.includes('with-fig'))).toMatch(/\$0\.21\s+12%\s/);
    expect(rows.find((r) => r.includes('without'))).not.toMatch(/\$/);
  });

  it('shows a cost below a cent as such, and no context once it stopped updating', async () => {
    const ctx = testContext({
      sessions: [session('quiet')],
      statusFiles: { quiet: reading('quiet', 7200, { costUsd: 0.004, contextPercent: 55 }) },
    });
    const [, row] = await ok(ctx, 'sessions');
    expect(row).toMatch(/<\$0\.01\s/);
    expect(row).not.toMatch(/55%/);
  });

  it('has no such columns without figures', async () => {
    const ctx = testContext({ sessions: [session('plain')] });
    expect((await ok(ctx, 'sessions'))[0]).not.toMatch(/COST|CTX/);
  });

  it('gives the figures in --json', async () => {
    const ctx = testContext({
      sessions: [session('a')],
      statusFiles: { a: reading('a', 20, { costUsd: 1.5, contextPercent: 30 }) },
    });
    const parsed = JSON.parse((await ok(ctx, 'sessions', '--json')).join('\n')) as Record<
      string,
      unknown
    >[];
    expect(parsed[0]).toMatchObject({ costUsd: 1.5, contextPercent: 30 });
  });
});

describe('usage costs', () => {
  const ledger = (session: string, instance: string, marks: [number, number][]): CostLedger => ({
    session,
    instance,
    marks: marks.map(([hoursAgo, costUsd]) => ({ ts: ago(hoursAgo * 3600), costUsd })),
  });
  const instance = (id: string, extra: Partial<Instance> = {}): Instance => ({
    id,
    projectIds: [],
    sessionIds: [],
    environment: HOST,
    cwd: '/w',
    state: 'active',
    createdAt: NOW,
    lastSeenAt: NOW,
    ...extra,
  });

  it('shows the cost of today, yesterday and the last seven days, at API prices', async () => {
    const ctx = testContext({
      costLedgers: [
        ledger('a', 'i1', [
          [24 * 9, 4],
          [30, 5],
          [2, 7],
        ]),
        ledger('b', 'i2', [[0, 0.5]]),
      ],
    });
    expect(await ok(ctx, 'usage')).toEqual([
      'No usage figures yet. Quotas are read from sessions started with Dranops, while they run.',
      'Cost at API prices: today $0.50, yesterday $2.00, last 7 days $3.50.',
    ]);
  });

  it('lists the cost per ticket and per feature', async () => {
    const ctx = testContext({
      costLedgers: [
        ledger('a', 'dev', [[1, 1.25]]),
        ledger('b', 'master', [[1, 0.25]]),
        ledger('c', 'other', [[1, 2]]),
      ],
    });
    await ctx.store.update(instancesSpec, () => [
      instance('dev', { ticket: { source: 'local', id: 'WEB-7' } }),
      instance('other', { ticket: { source: 'github', id: 'API-12' } }),
      instance('master', {
        role: 'master',
        feature: { name: 'Export', tickets: [], children: ['dev'] },
      }),
    ]);
    expect(await ok(ctx, 'usage', '--tickets')).toEqual([
      'Cost per ticket, at API prices:',
      '  WEB-7   $1.25',
      '  API-12  $2.00',
      'Cost per feature, its master and its instances together:',
      '  Export  $1.50',
    ]);
  });

  it('says when no cost was recorded', async () => {
    expect(await ok(testContext(), 'usage', '--tickets')).toEqual([
      'No cost recorded yet. It is kept from sessions started with Dranops.',
    ]);
  });
});

describe('usage --probe', () => {
  const stream = (fiveHour: number) =>
    JSON.stringify({
      type: 'rate_limit_event',
      session_id: 'probe-9',
      rate_limit_info: {
        unifiedWindows: {
          five_hour: { utilization: fiveHour, resetsAt: NOW_S + 3600 },
          seven_day: { utilization: 0.5, resetsAt: NOW_S + 2 * 86400 },
        },
      },
    });

  it('runs the probe, keeps what it read, and shows the quotas', async () => {
    const ctx = testContext({ probeStream: stream(0.12) });
    expect(await ok(ctx, 'usage', '--probe')).toEqual([
      'Reading the quotas: one short non-interactive run of the agent CLI (one model call).',
      '5-hour window  12% used, resets in 1h (reading 0s ago)',
      '7-day window   50% used, resets in 2d (reading 0s ago)',
    ]);
    expect((await ctx.hooks.allStatus()).map((s) => s.session)).toEqual(['probe-9']);
  });

  it('says when the run failed, or reported no quota', async () => {
    const failed = testContext({
      probeStream: new Error('The agent CLI "claude" is not on the PATH.'),
    });
    expect(await run(['usage', '--probe'], failed)).toBe(1);
    expect(failed.errors.join(' ')).toContain('is not on the PATH');
    const silent = testContext({ probeStream: '{"type":"result"}' });
    expect(await run(['usage', '--probe'], silent)).toBe(1);
    expect(silent.errors.join(' ')).toContain('The agent CLI did not report the quotas.');
  });
});

describe('config quota-probe', () => {
  it('is off until the user sets how often, and can be turned off again', async () => {
    const ctx = testContext();
    expect(await ok(ctx, 'config', 'quota-probe')).toEqual(['quota-probe  off']);
    expect(await ok(ctx, 'config', 'quota-probe', '60')).toEqual([
      'quota-probe  every 60 minutes, while no reading is newer (the desktop app runs it)',
    ]);
    expect(await ok(ctx, 'config')).toEqual([
      'language  en',
      'quota-probe  every 60 minutes, while no reading is newer (the desktop app runs it)',
    ]);
    expect(await ok(ctx, 'config', 'quota-probe', 'off')).toEqual(['quota-probe  off']);
  });

  it('refuses a probe more often than every quarter of an hour', async () => {
    const ctx = testContext();
    expect(await run(['config', 'quota-probe', '5'], ctx)).toBe(1);
    expect(ctx.errors.join(' ')).toContain('Give a number of minutes, 15 or more, or off.');
  });

  it('is kept when the support template is cleared', async () => {
    const ctx = testContext();
    await ok(ctx, 'config', 'quota-probe', '30');
    await ok(ctx, 'config', 'support-template', '--clear');
    expect(await ok(ctx, 'config', 'quota-probe')).toEqual([
      'quota-probe  every 30 minutes, while no reading is newer (the desktop app runs it)',
    ]);
  });
});
