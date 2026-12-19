import {
  HOST,
  sessionRows,
  wsl,
  type Instance,
  type Project,
  type SessionFacts,
  type Workflow,
} from '@dranops/core';
import { describe, expect, it } from 'vitest';

import type { InstanceView, Overview, TicketView } from '../shared/contract.js';
import {
  cardViews,
  failedOverview,
  instanceView,
  listedRows,
  longestWait,
  noteViews,
  rememberOutside,
  stoppedDistroNotes,
  wantedSessions,
  quotaProbeDue,
  withCosts,
  withFeatures,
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

  it('says an instance was adopted, and whether its window can be brought to front', () => {
    const rows = sessionRows(
      [
        facts('s-i1', { alive: true, pids: [42] }),
        facts('outside', { alive: true, pids: [43] }),
        facts('in-wsl', { alive: true, pids: [44], environment: wsl('Ubuntu') }),
        facts('gone', { pids: [] }),
      ],
      [project],
      [],
      NOW,
      rules,
      [instance('i1', { adopted: true })],
    );
    const views = new Map(rows.map((r) => [r.facts.sessionId, instanceView(r, { focus: true })]));
    expect(views.get('s-i1')).toMatchObject({ adopted: true, focusable: true });
    expect(views.get('outside')?.focusable).toBe(true);
    expect(views.get('outside')?.adopted).toBeUndefined();
    expect(views.get('in-wsl')?.focusable).toBeUndefined();
    expect(views.get('gone')?.focusable).toBeUndefined();
    // Where the system cannot bring a window to front, nothing offers it.
    expect(rows.map((r) => instanceView(r).focusable)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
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

  it('keeps the ended sessions started outside Dranops that the app saw running', () => {
    const rows = sessionRows([facts('seen'), facts('never')], [project], [], NOW, rules);
    expect(listedRows(rows, new Set(['seen'])).map((r) => r.facts.sessionId)).toEqual(['seen']);
  });
});

describe('rememberOutside', () => {
  const later = (hours: number) => new Date(Date.parse(NOW) + hours * 3600_000).toISOString();

  it('remembers the sessions seen running that belong to no instance, for a day', () => {
    const seen = rememberOutside(
      new Map(),
      [facts('outside', { alive: true }), facts('s-a', { alive: true }), facts('ended')],
      [instance('a')],
      NOW,
    );
    expect([...seen]).toEqual([['outside', NOW]]);
    // Still running an hour later: seen again then.
    const again = rememberOutside(seen, [facts('outside', { alive: true })], [], later(1));
    expect([...again]).toEqual([['outside', later(1)]]);
    // Ended: kept a day after it was last seen running, then forgotten.
    expect([...rememberOutside(again, [facts('outside')], [], later(24))]).toEqual([
      ['outside', later(1)],
    ]);
    expect([...rememberOutside(again, [facts('outside')], [], later(25.5))]).toEqual([]);
  });

  it('forgets a session once an instance adopted it', () => {
    const seen = new Map([['outside', NOW]]);
    const adopted = instance('a', { sessionIds: ['outside'], adopted: true });
    expect([...rememberOutside(seen, [facts('outside', { alive: true })], [adopted], NOW)]).toEqual(
      [],
    );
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
      services: [],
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
      written: [],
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
      services: [],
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
      written: [],
      error: { key: 'error.pass', params: { reason: 'the store is locked' } },
    });
  });
});

describe('withFeatures', () => {
  const view = (id: string, status: InstanceView['status']): InstanceView => ({
    key: id,
    instanceId: id,
    sessionId: `s-${id}`,
    environment: 'host',
    status,
  });
  const ticket = (id: string) => ({ source: 'local' as const, id });
  const master = instance('m', {
    role: 'master',
    projectIds: [],
    feature: {
      name: 'Faster checkout',
      tickets: [ticket('WEB-1'), ticket('WEB-2')],
      children: ['c1', 'c2', 'c3', 'gone'],
    },
  });
  const records = [
    master,
    instance('c1', { ticket: ticket('WEB-1') }),
    instance('c2', { ticket: ticket('WEB-2') }),
    instance('c3', { ticket: ticket('WEB-2'), state: 'archived' }),
    instance('o', { role: 'orchestrator', projectIds: [] }),
  ];
  const atGate: Workflow = {
    instanceId: 'c2',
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
    events: [],
  };

  it("shows a support session's request, its side as text", () => {
    const support = instance('s', {
      role: 'support',
      projectIds: [],
      support: {
        channel: 'phone',
        summary: 'Slow pages',
        target: 'production',
        servers: ['app-1'],
        sshSide: { kind: 'wsl', distro: 'Ubuntu' },
      },
    });
    expect(withFeatures([view('s', 'idle')], [support], [], NOW)).toEqual([
      {
        ...view('s', 'idle'),
        role: 'support',
        support: {
          channel: 'phone',
          summary: 'Slow pages',
          target: 'production',
          servers: ['app-1'],
          sshSide: 'wsl:Ubuntu',
        },
      },
    ]);
  });

  it("shows a master's feature, naming the children that need the user and why", () => {
    const shown = withFeatures(
      [view('m', 'idle'), view('c1', 'working'), view('c2', 'ended'), view('o', 'idle')],
      records,
      [atGate],
      NOW,
    );
    expect(shown[0]).toEqual({
      ...view('m', 'idle'),
      role: 'master',
      feature: {
        name: 'Faster checkout',
        tickets: ['WEB-1', 'WEB-2'],
        status: 'needs-you',
        children: [
          { key: 'c1', ticketId: 'WEB-1', standing: 'working' },
          { key: 'c2', ticketId: 'WEB-2', standing: 'needs-you', why: 'gate', step: 'plan' },
          { key: 'c3', ticketId: 'WEB-2', standing: 'archived' },
        ],
      },
    });
    expect(shown[1]).toEqual(view('c1', 'working'));
    expect(shown[3]).toEqual({ ...view('o', 'idle'), role: 'orchestrator' });
  });

  it('counts a child as paused once its session has ended for a while with a step left to run', () => {
    const toRun: Workflow = {
      instanceId: 'c1',
      steps: atGate.steps.map((s) => ({ ...s, mode: 'auto' as const, state: 'pending' as const })),
      events: [],
    };
    const child = (since: string) =>
      withFeatures(
        [view('m', 'idle'), { ...view('c1', 'ended'), since }],
        records,
        [toRun],
        '2026-01-01T10:01:00.000Z',
      )[0]?.feature?.children[0];
    // Ended a moment ago: the next step is starting.
    expect(child('2026-01-01T10:00:50.000Z')).toEqual({
      key: 'c1',
      ticketId: 'WEB-1',
      standing: 'working',
    });
    expect(child('2026-01-01T10:00:00.000Z')).toEqual({
      key: 'c1',
      ticketId: 'WEB-1',
      standing: 'needs-you',
      why: 'paused',
      step: 'plan',
    });
  });

  it('says which card a master proposed, for its child to be started under it', () => {
    const shown = withFeatures([view('m', 'idle')], records, [], NOW);
    const card = {
      id: 'card-1',
      kind: 'dispatch' as const,
      state: 'waiting' as const,
      createdAt: NOW,
      instanceId: 'm',
      reason: 'WEB-2 has no child yet.',
      proposal: { ticket: 'WEB-2' },
    };
    expect(cardViews([card], shown)[0]).toMatchObject({ fromKey: 'm', fromRole: 'master' });
    expect(cardViews([{ ...card, instanceId: 'c1' }], shown)[0]?.fromRole).toBeUndefined();
  });
});

describe('noteViews', () => {
  const listed: InstanceView[] = [
    { key: 'i1', sessionId: 's1', instanceId: 'i1', environment: 'host', status: 'idle' },
  ];
  const known = [{ id: 'WEB-1' }];
  const note = (id: string, createdAt: string, extra: object) => ({
    id,
    createdAt,
    text: `Note ${id}`,
    author: 'agent' as const,
    ...extra,
  });

  it('gives the notes that lead somewhere, newest first, with where each is', () => {
    const views = noteViews(
      [
        note('n1', '2026-01-01T08:00:00.000Z', { instanceId: 'i1', ticket: 'WEB-1' }),
        note('n2', '2026-01-01T09:00:00.000Z', { ticket: 'WEB-1', author: 'user' }),
        note('n3', '2026-01-01T07:00:00.000Z', { instanceId: 'i1' }),
      ],
      listed,
      known,
    );
    expect(views).toEqual([
      {
        id: 'n2',
        at: '2026-01-01T09:00:00.000Z',
        author: 'user',
        text: 'Note n2',
        ticketId: 'WEB-1',
      },
      {
        id: 'n1',
        at: '2026-01-01T08:00:00.000Z',
        author: 'agent',
        text: 'Note n1',
        instanceKey: 'i1',
        ticketId: 'WEB-1',
      },
      {
        id: 'n3',
        at: '2026-01-01T07:00:00.000Z',
        author: 'agent',
        text: 'Note n3',
        instanceKey: 'i1',
      },
    ]);
  });

  it('leaves out a note whose instance is not listed and whose ticket is not known', () => {
    const views = noteViews(
      [
        note('n1', NOW, { instanceId: 'gone' }),
        note('n2', NOW, { ticket: 'OLD-9' }),
        note('n3', NOW, { instanceId: 'gone', ticket: 'WEB-1' }),
      ],
      listed,
      known,
    );
    expect(views.map((n) => n.id)).toEqual(['n3']);
    expect(views[0]?.instanceKey).toBeUndefined();
  });
});

describe('cardViews, from a session that coordinates', () => {
  it('names its role, never its raw id, when it has no ticket or title', () => {
    const orchestrator: InstanceView = {
      key: 'o1',
      instanceId: 'o1',
      sessionId: 's-o1',
      environment: 'host',
      status: 'idle',
      role: 'orchestrator',
    };
    const card = {
      id: 'card-1',
      kind: 'dispatch' as const,
      state: 'waiting' as const,
      createdAt: NOW,
      instanceId: 'o1',
      reason: 'WEB-2 waits.',
      proposal: { ticket: 'WEB-2' },
    };
    const view = cardViews([card], [orchestrator])[0];
    expect(view).toMatchObject({ fromKey: 'o1', fromRole: 'orchestrator' });
    expect(view?.from).toBeUndefined();
  });
});

describe('withCosts', () => {
  const ledger = (session: string, instanceId: string, ts: string, costUsd: number) => ({
    session,
    instance: instanceId,
    marks: [{ ts, costUsd }],
  });
  const view = (id: string, extra: Partial<InstanceView> = {}): InstanceView => ({
    key: id,
    instanceId: id,
    sessionId: `s-${id}`,
    environment: 'host',
    status: 'idle',
    ...extra,
  });
  const ticketView = (id: string): TicketView => ({
    id,
    title: id,
    state: 'open',
    projectKeys: ['WEB'],
    source: 'local',
    labels: [],
    assignees: [],
  });
  const records = [
    instance('dev', { ticket: { source: 'local', id: 'WEB-1' } }),
    instance('m', {
      role: 'master',
      projectIds: [],
      feature: { name: 'Export', tickets: [], children: ['dev'] },
    }),
  ];
  const utcDay = (iso: string) => iso.slice(0, 10);

  it("gives each instance every session's cost, each ticket and feature its own, and the days", () => {
    const shown = withCosts(
      {
        instances: [
          view('dev', { costUsd: 0.5 }),
          view('m', {
            feature: { name: 'Export', tickets: [], status: 'working', children: [] },
          }),
        ],
        tickets: [ticketView('WEB-1'), ticketView('WEB-2')],
      },
      [
        ledger('s-old', 'dev', '2025-12-31T09:00:00.000Z', 2),
        ledger('s-dev', 'dev', '2026-01-01T09:00:00.000Z', 0.5),
        ledger('s-m', 'm', '2026-01-01T08:00:00.000Z', 0.25),
      ],
      records,
      utcDay,
      NOW,
    );
    expect(shown.instances.map((v) => v.costUsd)).toEqual([2.5, 0.25]);
    expect(shown.instances[1]?.feature?.costUsd).toBe(2.75);
    expect(shown.tickets.map((t) => t.costUsd)).toEqual([2.5, undefined]);
    expect(shown.costs).toEqual({ today: 0.75, yesterday: 2, week: 2.75 });
  });

  it('keeps the figures it had when no cost was recorded', () => {
    const shown = withCosts(
      { instances: [view('dev', { costUsd: 0.5 })], tickets: [ticketView('WEB-1')] },
      [],
      records,
      utcDay,
      NOW,
    );
    expect(shown.instances[0]?.costUsd).toBe(0.5);
    expect(shown.tickets[0]?.costUsd).toBeUndefined();
    expect(shown.costs).toBeUndefined();
  });
});

describe('quotaProbeDue', () => {
  const quota = (minutesAgo: number) => ({
    window: 'five-hour' as const,
    used: 10,
    expired: false,
    at: new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString(),
  });

  it('runs the scheduled probe only when the user set one and no reading is newer', () => {
    expect(quotaProbeDue({ now: NOW, quotas: [] }, undefined)).toBe(false);
    expect(quotaProbeDue({ now: NOW, quotas: [], quotaProbeMinutes: 60 }, undefined)).toBe(true);
    expect(quotaProbeDue({ now: NOW, quotas: [quota(20)], quotaProbeMinutes: 60 }, undefined)).toBe(
      false,
    );
    expect(quotaProbeDue({ now: NOW, quotas: [quota(90)], quotaProbeMinutes: 60 }, undefined)).toBe(
      true,
    );
    const tried = new Date(Date.parse(NOW) - 10 * 60_000).toISOString();
    expect(quotaProbeDue({ now: NOW, quotas: [], quotaProbeMinutes: 60 }, tried)).toBe(false);
  });
});
