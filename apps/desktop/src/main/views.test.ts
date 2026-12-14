import {
  HOST,
  sessionRows,
  wsl,
  type Instance,
  type Project,
  type SessionFacts,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { InstanceView, Overview } from '../shared/contract.js';
import {
  failedOverview,
  instanceView,
  listedRows,
  longestWait,
  stoppedDistroNotes,
  wantedSessions,
} from './views.js';

const NOW = '2026-01-01T10:00:00.000Z';
const project: Project = {
  id: 'p1',
  key: 'WEB',
  name: 'web',
  environment: HOST,
  path: 'C:\\work\\web',
  createdAt: NOW,
};

function facts(sessionId: string, extra: Partial<SessionFacts> = {}): SessionFacts {
  return { sessionId, environment: HOST, alive: false, midTurn: false, ...extra };
}

function instance(id: string, extra: Partial<Instance> = {}): Instance {
  return {
    id,
    projectIds: ['p1'],
    environment: HOST,
    cwd: 'C:\\work\\web',
    sessionIds: [`s-${id}`],
    state: 'active',
    createdAt: NOW,
    lastSeenAt: NOW,
    ...extra,
  };
}

const rules = { caseInsensitive: true };

describe('instanceView', () => {
  it('shows an instance with its ticket, branch, figures and last answer', () => {
    const [row] = sessionRows(
      [
        facts('s-i1', {
          alive: true,
          title: 'Fix',
          lastAnswer: 'Done.',
          lastAnswerAt: '2026-01-01T09:59:00.000Z',
          gitBranch: 'main',
        }),
      ],
      [project],
      [],
      NOW,
      rules,
      [
        instance('i1', {
          ticket: { source: 'local', id: 'WEB-1' },
          folders: [
            { projectId: 'p1', path: 'C:\\work\\web', worktree: false, branch: 'fix/WEB-1_x' },
          ],
        }),
      ],
      new Map(),
      new Map([['s-i1', { session: 's-i1', ts: NOW, costUsd: 0.5, contextPercent: 20 }]]),
    );
    expect(row && instanceView(row)).toEqual({
      key: 'i1',
      sessionId: 's-i1',
      instanceId: 'i1',
      environment: 'host',
      status: 'unread',
      since: '2026-01-01T09:59:00.000Z',
      title: 'Fix',
      projectKey: 'WEB',
      ticketId: 'WEB-1',
      branch: 'fix/WEB-1_x',
      costUsd: 0.5,
      contextPercent: 20,
      lastAnswer: 'Done.',
      lastAnswerAt: '2026-01-01T09:59:00.000Z',
      cwd: 'C:\\work\\web',
      place: { environment: 'host', path: 'C:\\work\\web' },
    });
  });

  it("opens shells on the project's side, even when the agent runs on Windows", () => {
    const linux: Project = { ...project, environment: wsl('Ubuntu'), path: '/home/user/web' };
    const [row] = sessionRows(
      [facts('s-i1', { alive: true })],
      [linux],
      [],
      NOW,
      rules,
      [
        instance('i1', {
          cwd: '\\\\wsl.localhost\\Ubuntu\\home\\user\\web',
          folders: [{ projectId: 'p1', path: '/home/user/web', worktree: false }],
        }),
      ],
      new Map(),
      new Map(),
    );
    expect(row && instanceView(row).place).toEqual({
      environment: 'wsl:Ubuntu',
      path: '/home/user/web',
    });
  });

  it("takes the transcript's branch for a session Dranops did not start, but not a detached HEAD", () => {
    const rows = sessionRows(
      [
        facts('x', { gitBranch: 'main', alive: true }),
        facts('y', { gitBranch: 'HEAD', alive: true }),
      ],
      [],
      [],
      NOW,
      rules,
    );
    expect(rows.map((r) => instanceView(r).branch)).toEqual(['main', undefined]);
    expect(rows.map((r) => instanceView(r).key)).toEqual(['x', 'y']);
  });
});

describe('listedRows', () => {
  it('keeps instances unless archived, and other sessions until they end', () => {
    const rows = sessionRows(
      [facts('s-a'), facts('s-b'), facts('free-live', { alive: true }), facts('free-ended')],
      [project],
      [],
      NOW,
      rules,
      [instance('a'), instance('b', { state: 'archived' })],
    );
    expect(
      listedRows(rows)
        .map((r) => r.facts.sessionId)
        .sort(),
    ).toEqual(['free-live', 's-a']);
    expect(wantedSessions([instance('a'), instance('b', { state: 'archived' })])).toEqual(['s-a']);
  });
});

describe('longestWait', () => {
  const v = (key: string, status: InstanceView['status'], since: string): InstanceView => ({
    key,
    sessionId: key,
    environment: 'host',
    status,
    since,
  });

  it('is the oldest instance that needs the user, never a working or idle one', () => {
    const list = [
      v('a', 'working', '2026-01-01T08:00:00.000Z'),
      v('b', 'needs-you:question', '2026-01-01T09:30:00.000Z'),
      v('c', 'unread', '2026-01-01T09:00:00.000Z'),
      v('d', 'idle', '2026-01-01T07:00:00.000Z'),
    ];
    expect(longestWait(list)?.key).toBe('c');
    expect(longestWait(list.slice(0, 1))).toBeUndefined();
  });
});

describe('stoppedDistroNotes', () => {
  it('names each stopped distribution holding a project, once', () => {
    const inWsl = (id: string, distro: string): Project => ({
      ...project,
      id,
      environment: wsl(distro),
      path: '/home/user/x',
    });
    expect(
      stoppedDistroNotes(
        [project, inWsl('a', 'Ubuntu'), inWsl('b', 'ubuntu'), inWsl('c', 'Debian')],
        ['Debian'],
      ),
    ).toEqual([{ key: 'note.distro-stopped', params: { distro: 'ubuntu' } }]);
  });
});

describe('failedOverview', () => {
  const flags = { now: NOW, demo: false, pseudo: false };

  it('keeps the figures of the last pass that worked, and says why this one failed', () => {
    const previous: Overview = {
      ...flags,
      now: '2026-01-01T09:59:58.000Z',
      language: 'fr',
      projects: [{ id: 'p1', key: 'WEB', name: 'web', environment: 'host', path: 'C:\\work\\web' }],
      tickets: [],
      ticketSyncs: [],
      ticketFilters: {},
      efforts: [],
      templates: [],
      models: [],
      instances: [{ key: 'a', sessionId: 's-a', environment: 'host', status: 'working' }],
      quotas: [],
      cards: [],
      notes: [],
    };
    expect(failedOverview(previous, 'projects.json is not valid JSON', flags)).toEqual({
      ...previous,
      error: { key: 'error.pass', params: { reason: 'projects.json is not valid JSON' } },
    });
  });

  it('shows an empty overview with the reason when no pass ever worked', () => {
    expect(failedOverview(undefined, 'the store is locked', flags)).toEqual({
      ...flags,
      language: 'en',
      projects: [],
      tickets: [],
      ticketSyncs: [],
      ticketFilters: {},
      efforts: [],
      templates: [],
      models: [],
      instances: [],
      quotas: [],
      cards: [],
      notes: [],
      error: { key: 'error.pass', params: { reason: 'the store is locked' } },
    });
  });
});
