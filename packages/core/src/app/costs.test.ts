import { describe, expect, it } from 'vitest';

import type { Instance } from '../domain/instance.js';
import {
  costByDay,
  costByInstance,
  parseCostLedger,
  ticketCosts,
  type CostLedger,
} from './costs.js';

const ledger = (
  session: string,
  instance: string | undefined,
  marks: [string, number][],
): CostLedger => ({
  session,
  ...(instance !== undefined ? { instance } : {}),
  marks: marks.map(([ts, costUsd]) => ({ ts, costUsd })),
});

// Days in UTC keep the tests independent of the machine's time zone.
const utcDay = (iso: string) => iso.slice(0, 10);

describe('parseCostLedger', () => {
  it('keeps the marks it can read, in time order', () => {
    const text = JSON.stringify({
      session: 's1',
      instance: 'i1',
      marks: [
        { ts: '2026-12-14T10:30:00.000Z', costUsd: 1.5 },
        { ts: 'not a time', costUsd: 2 },
        { ts: '2026-12-14T10:00:00.000Z', costUsd: 1 },
        { ts: '2026-12-14T11:00:00.000Z', costUsd: -1 },
      ],
    });
    expect(parseCostLedger(text)).toEqual(
      ledger('s1', 'i1', [
        ['2026-12-14T10:00:00.000Z', 1],
        ['2026-12-14T10:30:00.000Z', 1.5],
      ]),
    );
  });

  it('gives nothing for a file without a session or unreadable', () => {
    expect(parseCostLedger('{"marks":[]}')).toBeUndefined();
    expect(parseCostLedger('{"session":"s1","ma')).toBeUndefined();
  });
});

describe('costByDay', () => {
  it('gives each day what was spent during it', () => {
    const days = costByDay(
      [
        ledger('s1', 'i1', [
          ['2026-12-13T22:00:00.000Z', 1],
          ['2026-12-13T23:50:00.000Z', 3],
          ['2026-12-14T00:20:00.000Z', 4],
          ['2026-12-14T09:00:00.000Z', 4.5],
        ]),
        ledger('s2', undefined, [['2026-12-14T12:00:00.000Z', 2]]),
      ],
      utcDay,
    );
    expect(Object.fromEntries(days)).toEqual({ '2026-12-13': 3, '2026-12-14': 3.5 });
  });

  it('counts a session that started its cost again, as a resumed one does, from zero', () => {
    const days = costByDay(
      [
        ledger('s1', 'i1', [
          ['2026-12-14T10:00:00.000Z', 5],
          ['2026-12-15T09:00:00.000Z', 0.5],
          ['2026-12-15T10:00:00.000Z', 1],
        ]),
      ],
      utcDay,
    );
    expect(Object.fromEntries(days)).toEqual({ '2026-12-14': 5, '2026-12-15': 1 });
  });
});

describe('costByInstance', () => {
  it('adds up every session of an instance, a restarted one included', () => {
    const costs = costByInstance([
      ledger('s1', 'i1', [
        ['2026-12-14T10:00:00.000Z', 2],
        ['2026-12-14T11:00:00.000Z', 0.25],
      ]),
      ledger('s2', 'i1', [['2026-12-14T12:00:00.000Z', 1]]),
      ledger('s3', 'i2', [['2026-12-14T12:00:00.000Z', 4]]),
      ledger('s4', undefined, [['2026-12-14T12:00:00.000Z', 8]]),
    ]);
    expect(Object.fromEntries(costs)).toEqual({ i1: 3.25, i2: 4 });
  });
});

describe('ticketCosts', () => {
  const instance = (id: string, extra: Partial<Instance> = {}): Instance => ({
    id,
    projectIds: ['p1'],
    sessionIds: [],
    environment: { kind: 'host' },
    cwd: 'C:\\w',
    state: 'active',
    createdAt: '2026-12-14T09:00:00.000Z',
    lastSeenAt: '2026-12-14T09:00:00.000Z',
    ...extra,
  });

  it("adds a ticket's instances, and gives a master its own cost and its children's", () => {
    const instances = [
      instance('dev', { ticket: { source: 'local', id: 'WEB-7' } }),
      instance('review', { ticket: { source: 'local', id: 'WEB-7' } }),
      instance('other', { ticket: { source: 'github', id: 'API-7' } }),
      instance('master', {
        role: 'master',
        feature: { name: 'Export', tickets: [], children: ['dev', 'other', 'gone'] },
      }),
      instance('free'),
    ];
    const costs = new Map([
      ['dev', 1],
      ['review', 0.5],
      ['other', 2],
      ['master', 0.25],
      ['free', 9],
    ]);
    expect(ticketCosts(instances, costs)).toEqual({
      tickets: [
        { ticket: { source: 'local', id: 'WEB-7' }, costUsd: 1.5 },
        { ticket: { source: 'github', id: 'API-7' }, costUsd: 2 },
      ],
      features: [{ master: 'master', costUsd: 3.25 }],
    });
  });
});

describe('ticketCosts, without a recorded cost', () => {
  it('leaves out a ticket or a feature none of whose instances recorded a cost', () => {
    const base = {
      projectIds: [],
      sessionIds: [],
      environment: { kind: 'host' as const },
      cwd: '/w',
      state: 'active' as const,
      createdAt: '2026-12-14T09:00:00.000Z',
      lastSeenAt: '2026-12-14T09:00:00.000Z',
    };
    const instances: Instance[] = [
      { ...base, id: 'dev', ticket: { source: 'local', id: 'WEB-9' } },
      {
        ...base,
        id: 'master',
        role: 'master',
        feature: { name: 'Export', tickets: [], children: ['dev'] },
      },
    ];
    expect(ticketCosts(instances, new Map())).toEqual({ tickets: [], features: [] });
  });
});
