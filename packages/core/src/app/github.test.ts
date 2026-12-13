import { describe, expect, it } from 'vitest';

import type { Ticket } from '../domain/ticket.js';
import type { Result } from '../result.js';
import {
  githubLink,
  mergePulls,
  mergeSynced,
  parseGhIssues,
  parseGhPulls,
  parseGithubRemote,
} from './github.js';

const LINK = { repo: 'example-owner/example-repo', key: 'EXR' };
const NOW = '2026-03-01T00:00:00Z';

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

// As `gh issue list --json number,title,body,state,labels,assignees,milestone,url,createdAt,updatedAt` prints it.
const ISSUES = JSON.stringify([
  {
    assignees: [{ id: 'A1', login: 'user-a', name: 'User A' }],
    body: 'Steps to reproduce:\n1. open the page',
    createdAt: '2026-01-10T09:00:00Z',
    labels: [
      { id: 'L1', name: 'bug', description: '', color: 'd73a4a' },
      { id: 'L2', name: 'good first issue', description: '', color: '7057ff' },
    ],
    milestone: { number: 2, title: 'Cycle 4', description: '', dueOn: null },
    number: 12,
    state: 'OPEN',
    title: 'Crash on an empty list ',
    updatedAt: '2026-02-01T10:00:00Z',
    url: 'https://github.com/example-owner/example-repo/issues/12',
  },
  {
    assignees: [],
    body: '',
    createdAt: '2026-01-11T09:00:00Z',
    labels: [],
    milestone: null,
    number: 3,
    state: 'CLOSED',
    title: 'Old request',
    updatedAt: '2026-01-12T09:00:00Z',
    url: 'https://github.com/example-owner/example-repo/issues/3',
  },
]);

describe('parseGhIssues', () => {
  it('reads issues as tickets of the project, under the link key', () => {
    const [first, second] = value(parseGhIssues(ISSUES, LINK, 'p1'));
    expect(first).toEqual({
      ref: { source: 'github', id: 'EXR-12' },
      title: 'Crash on an empty list',
      body: 'Steps to reproduce:\n1. open the page',
      state: 'open',
      projectIds: ['p1'],
      createdAt: '2026-01-10T09:00:00Z',
      updatedAt: '2026-02-01T10:00:00Z',
      labels: ['bug', 'good first issue'],
      assignees: ['user-a'],
      milestone: 'Cycle 4',
      url: 'https://github.com/example-owner/example-repo/issues/12',
    });
    expect(second).toMatchObject({ state: 'closed', labels: [], assignees: [] });
    expect(second).not.toHaveProperty('milestone');
  });

  it('reads an empty list as no tickets', () => {
    expect(value(parseGhIssues('[]', LINK, 'p1'))).toEqual([]);
  });

  it('fails on output that is not a list of issues, rather than showing none', () => {
    expect(parseGhIssues('', LINK, 'p1')).toEqual({
      ok: false,
      error: 'gh printed something that is not JSON for the issues.',
    });
    expect(parseGhIssues('{"message":"Bad credentials"}', LINK, 'p1')).toEqual({
      ok: false,
      error: 'gh did not print a list of issues.',
    });
    expect(parseGhIssues('[{"number":5,"title":"x","state":"DRAFT"}]', LINK, 'p1')).toEqual({
      ok: false,
      error: 'gh printed an unexpected issue: issue 5 has an unknown state.',
    });
  });
});

// As `gh pr list --json number,title,state,headRefName,isDraft,url,updatedAt` prints it.
const PULLS = JSON.stringify([
  {
    headRefName: 'feat/EXR-12_crash-on-an-empty-list',
    isDraft: true,
    number: 40,
    state: 'OPEN',
    title: 'EXR-12: no crash on an empty list',
    updatedAt: '2026-02-02T10:00:00Z',
    url: 'https://github.com/example-owner/example-repo/pull/40',
  },
  {
    headRefName: 'fix/old',
    isDraft: false,
    number: 31,
    state: 'MERGED',
    title: 'Fix the old thing',
    updatedAt: '2026-01-20T10:00:00Z',
    url: 'https://github.com/example-owner/example-repo/pull/31',
  },
]);

describe('parseGhPulls', () => {
  it('reads pull requests with their branch and state', () => {
    expect(value(parseGhPulls(PULLS, 'p1'))).toEqual([
      {
        projectId: 'p1',
        number: 40,
        title: 'EXR-12: no crash on an empty list',
        state: 'open',
        branch: 'feat/EXR-12_crash-on-an-empty-list',
        draft: true,
        url: 'https://github.com/example-owner/example-repo/pull/40',
        updatedAt: '2026-02-02T10:00:00Z',
      },
      expect.objectContaining({ number: 31, state: 'merged', draft: false }),
    ]);
  });

  it('keeps the issues a pull request closes, by their address', () => {
    const closing = JSON.stringify([
      {
        number: 44,
        title: 'Fix the empty list',
        state: 'OPEN',
        headRefName: '12-empty-list',
        isDraft: false,
        url: 'https://github.com/example-owner/example-repo/pull/44',
        updatedAt: '2026-02-03T10:00:00Z',
        closingIssuesReferences: [
          {
            id: 'I1',
            number: 12,
            repository: {
              id: 'R1',
              name: 'example-repo',
              owner: { id: 'O1', login: 'example-owner' },
            },
            url: 'https://github.com/example-owner/example-repo/issues/12',
          },
          { number: 3 },
        ],
      },
    ]);
    expect(value(parseGhPulls(closing, 'p1'))[0]?.closes).toEqual([
      'https://github.com/example-owner/example-repo/issues/12',
    ]);
  });

  it('fails on a pull request it cannot read', () => {
    expect(parseGhPulls('[{"number":2,"state":"OPEN"}]', 'p1')).toEqual({
      ok: false,
      error: 'gh printed an unexpected pull request: 2 lacks a field.',
    });
  });
});

describe('parseGithubRemote', () => {
  it.each([
    ['https://github.com/example-owner/example-repo.git', 'example-owner/example-repo'],
    ['https://github.com/example-owner/example-repo', 'example-owner/example-repo'],
    ['https://user@github.com/example-owner/example-repo.git', 'example-owner/example-repo'],
    ['git@github.com:example-owner/example.repo.git', 'example-owner/example.repo'],
    ['ssh://git@github.com/example-owner/example-repo.git', 'example-owner/example-repo'],
  ])('reads %s', (url, repo) => {
    expect(parseGithubRemote(url)).toBe(repo);
  });

  it.each(['https://example.com/owner/repo.git', 'git@example.com:owner/repo.git', '/srv/repo'])(
    'refuses %s, which is not on GitHub',
    (url) => {
      expect(parseGithubRemote(url)).toBeUndefined();
    },
  );
});

describe('githubLink', () => {
  it('derives a key from the repository name, never one in use', () => {
    expect(value(githubLink('example-owner/web-shop', new Set(['APP'])))).toEqual({
      repo: 'example-owner/web-shop',
      key: 'WEBSHO',
    });
    expect(value(githubLink('example-owner/web-shop', new Set(['WEBSHO']))).key).toBe('WEBSHOB');
  });

  it('takes the key given, refusing one in use', () => {
    expect(value(githubLink('o/r', new Set(), 'gh')).key).toBe('GH');
    expect(githubLink('o/r', new Set(['GH']), 'GH')).toEqual({
      ok: false,
      error: 'The key GH is already used.',
    });
  });

  it('refuses what is not a repository', () => {
    expect(githubLink('just-a-name', new Set()).ok).toBe(false);
    expect(githubLink('owner/..', new Set()).ok).toBe(false);
  });
});

const ticket = (id: string, state: 'open' | 'closed', extra: Partial<Ticket> = {}): Ticket => ({
  ref: { source: 'github', id },
  title: id,
  body: '',
  state,
  projectIds: ['p1'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

describe('mergeSynced', () => {
  const project = { id: 'p1', github: LINK };

  it('takes what GitHub says, keeping the projects added in Dranops', () => {
    const stored = [ticket('EXR-1', 'open', { projectIds: ['p1', 'p2'], title: 'old' })];
    const merged = mergeSynced(
      stored,
      project,
      { open: [ticket('EXR-1', 'open')], closed: [] },
      NOW,
    );
    expect(merged).toEqual([ticket('EXR-1', 'open', { projectIds: ['p1', 'p2'] })]);
  });

  it('closes an open ticket that is no longer among the open issues', () => {
    const merged = mergeSynced([ticket('EXR-1', 'open')], project, { open: [], closed: [] }, NOW);
    expect(merged).toEqual([ticket('EXR-1', 'closed', { updatedAt: NOW })]);
  });

  it('adds new issues and leaves other tickets alone', () => {
    const local: Ticket = { ...ticket('APP-1', 'open'), ref: { source: 'local', id: 'APP-1' } };
    const other = ticket('OTH-1', 'open');
    const merged = mergeSynced(
      [local, other],
      project,
      { open: [ticket('EXR-2', 'open')], closed: [ticket('EXR-3', 'closed')] },
      NOW,
    );
    expect(merged.map((t) => t.ref.id)).toEqual(['APP-1', 'OTH-1', 'EXR-3', 'EXR-2']);
  });
});

describe('mergePulls', () => {
  it("replaces one project's pull requests", () => {
    const [pull] = value(parseGhPulls(PULLS, 'p1'));
    if (!pull) throw new Error('no pull');
    const kept = { ...pull, projectId: 'p2' };
    expect(mergePulls([pull, kept], 'p1', [])).toEqual([kept]);
  });
});
