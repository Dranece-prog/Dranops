import { HOST, type Project, type Ticket } from '@dranops/core';
import { describe, expect, it } from 'vitest';

import { ticketDetailOf, ticketFilterViews, ticketSyncViews, ticketViews } from './views.js';

const web: Project = {
  id: 'p1',
  key: 'WEB',
  name: 'web',
  environment: HOST,
  path: 'C:\\work\\web',
  github: { repo: 'example-owner/web', key: 'GH' },
  createdAt: '2026-01-01T00:00:00Z',
};
const api: Project = { ...web, id: 'p2', key: 'API', name: 'api', path: 'C:\\work\\api' };
delete (api as { github?: unknown }).github;

describe('ticket views', () => {
  it('carries what the source tells, empty for a local ticket', () => {
    const issue: Ticket = {
      ref: { source: 'github', id: 'GH-4' },
      title: 'Crash',
      body: 'text',
      state: 'open',
      projectIds: ['p1', 'gone'],
      createdAt: 'a',
      updatedAt: 'b',
      labels: ['bug'],
      assignees: ['user-a'],
      milestone: 'Cycle 2',
      url: 'https://github.com/example-owner/web/issues/4',
    };
    const plain: Ticket = {
      ref: { source: 'local', id: 'WEB-1' },
      title: 'Crash',
      body: 'text',
      state: 'open',
      projectIds: ['p1'],
      createdAt: 'a',
      updatedAt: 'b',
    };
    expect(ticketViews([issue, plain], [web])).toEqual([
      {
        id: 'GH-4',
        title: 'Crash',
        state: 'open',
        projectKeys: ['WEB'],
        source: 'github',
        labels: ['bug'],
        assignees: ['user-a'],
        milestone: 'Cycle 2',
        url: 'https://github.com/example-owner/web/issues/4',
      },
      {
        id: 'WEB-1',
        title: 'Crash',
        state: 'open',
        projectKeys: ['WEB'],
        source: 'local',
        labels: [],
        assignees: [],
      },
    ]);
  });

  it('marks a ticket whose source no project reads any more', () => {
    const left: Ticket = {
      ref: { source: 'linear', id: 'ENG-4' },
      title: 'Old team',
      body: '',
      state: 'open',
      projectIds: ['p1'],
      createdAt: 'a',
      updatedAt: 'b',
    };
    expect(ticketViews([left], [web])[0]?.detached).toBe(true);
    const linked = { ...web, tracker: { service: 'linear' as const, scope: 'ENG', key: 'ENG' } };
    expect(ticketViews([left], [linked])[0]?.detached).toBeUndefined();
  });

  it('gives each linked project a sync line, synced or not', () => {
    expect(ticketSyncViews([web, api], [])).toEqual([
      { projectKey: 'WEB', repo: 'example-owner/web' },
    ]);
    const failure = { at: '2026-01-02T00:00:00Z', reason: 'gh failed' };
    expect(
      ticketSyncViews(
        [web],
        [{ projectId: 'p1', syncedAt: '2026-01-01T00:00:00Z', failure, login: 'user-a' }],
      ),
    ).toEqual([
      {
        projectKey: 'WEB',
        repo: 'example-owner/web',
        syncedAt: '2026-01-01T00:00:00Z',
        failure,
        login: 'user-a',
      },
    ]);
  });

  it('gives a line for a Linear or Asana link, apart from the GitHub one', () => {
    const tracked: Project = { ...web, tracker: { service: 'linear', scope: 'SHOP', key: 'SHOP' } };
    const failure = { at: '2026-01-02T00:00:00Z', reason: 'not signed in' };
    expect(
      ticketSyncViews(
        [tracked],
        [
          { projectId: 'p1', syncedAt: '2026-01-01T00:00:00Z', login: 'user-a' },
          { projectId: 'p1', source: 'linear', failure },
        ],
      ),
    ).toEqual([
      {
        projectKey: 'WEB',
        repo: 'example-owner/web',
        syncedAt: '2026-01-01T00:00:00Z',
        login: 'user-a',
      },
      { projectKey: 'WEB', repo: 'SHOP', source: 'linear', failure },
    ]);
  });

  it('names remembered filters by project key, forgetting removed projects', () => {
    expect(
      ticketFilterViews(
        [web],
        [
          { scope: '*', text: 'label:bug' },
          { scope: 'p1', text: 'state:all' },
          { scope: 'removed', text: 'x' },
        ],
      ),
    ).toEqual({ '*': 'label:bug', WEB: 'state:all' });
  });
});

describe('ticketDetailOf', () => {
  it("reads what 'ticket show --json' prints", () => {
    const printed = JSON.stringify({
      ref: { source: 'github', id: 'GH-4' },
      title: 'Crash',
      branches: [{ project: 'WEB', name: 'fix/GH-4', local: false, remote: true }],
      pullRequests: [
        {
          project: 'WEB',
          number: 9,
          title: 'GH-4: fix',
          state: 'merged',
          draft: false,
          branch: 'fix/GH-4',
          branchKnown: true,
          url: 'u',
        },
      ],
      instances: [
        {
          id: 'abc',
          state: 'sleeping',
          folders: [{ project: 'WEB', path: 'C:\\w', worktree: true, branch: 'fix/GH-4' }],
        },
      ],
      unreadable: ['API'],
      stopped: [{ project: 'DOCS', distro: 'Ubuntu' }],
    });
    expect(ticketDetailOf(printed)).toEqual({
      id: 'GH-4',
      branches: [{ project: 'WEB', name: 'fix/GH-4', local: false, remote: true }],
      pullRequests: [
        {
          project: 'WEB',
          number: 9,
          title: 'GH-4: fix',
          state: 'merged',
          draft: false,
          branch: 'fix/GH-4',
          branchKnown: true,
          url: 'u',
        },
      ],
      instances: [
        {
          id: 'abc',
          state: 'sleeping',
          folders: [{ project: 'WEB', path: 'C:\\w', worktree: true, branch: 'fix/GH-4' }],
        },
      ],
      unreadable: ['API'],
      stopped: [{ project: 'DOCS', distro: 'Ubuntu' }],
    });
  });

  it('refuses output that is not a ticket with its links', () => {
    expect(ticketDetailOf('Created WEB-1')).toBeUndefined();
    expect(ticketDetailOf('{"ref":{"id":"WEB-1"}}')).toBeUndefined();
  });
});
