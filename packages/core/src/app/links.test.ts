import { describe, expect, it } from 'vitest';

import type { PullRequest } from '../domain/pull-request.js';
import type { Ticket } from '../domain/ticket.js';
import { ticketLinks, unlinked, type ProjectBranches } from './links.js';

const ticket = (id: string): Pick<Ticket, 'ref'> => ({ ref: { source: 'github', id } });

const pull = (number: number, branch: string, title = 'Some change', projectId = 'web') =>
  ({
    projectId,
    number,
    title,
    state: 'open',
    branch,
    draft: false,
    url: `https://github.com/example-owner/web/pull/${String(number)}`,
    updatedAt: '2026-01-01T00:00:00Z',
  }) satisfies PullRequest;

const repos: ProjectBranches[] = [
  {
    projectId: 'web',
    baseBranch: 'main',
    branches: [
      { name: 'main', local: true, remote: true },
      { name: 'feat/GH-12_empty-list', local: true, remote: true },
      { name: 'fix/gh-12-retry', local: false, remote: true },
      { name: 'feat/GH-120_other', local: true, remote: false },
      { name: 'spike/cache', local: true, remote: false },
    ],
  },
  {
    projectId: 'api',
    baseBranch: 'main',
    branches: [
      { name: 'main', local: true, remote: true },
      { name: 'feat/GH-12_api-side', local: true, remote: false },
    ],
  },
];

describe('ticketLinks', () => {
  it('finds every branch of one ticket, local or on origin only, in each repository', () => {
    expect(ticketLinks(ticket('GH-12'), repos, []).branches).toEqual([
      { projectId: 'web', name: 'feat/GH-12_empty-list', local: true, remote: true },
      { projectId: 'web', name: 'fix/gh-12-retry', local: false, remote: true },
      { projectId: 'api', name: 'feat/GH-12_api-side', local: true, remote: false },
    ]);
  });

  it('links pull requests by branch or by an upper-case code in the title', () => {
    const pulls = [
      pull(40, 'feat/GH-12_empty-list'),
      pull(41, 'patch-1', 'GH-12: a fix from a fork'),
      pull(42, 'patch-2', 'about gh-12, lower case'),
      pull(43, 'feat/GH-120_other'),
    ];
    expect(ticketLinks(ticket('GH-12'), repos, pulls).pulls.map((p) => p.number)).toEqual([40, 41]);
  });

  it('says when a pull request has no branch here (a fork, or deleted after the merge)', () => {
    const pulls = [pull(40, 'feat/GH-12_empty-list'), pull(41, 'patch-1', 'GH-12: from a fork')];
    expect(
      ticketLinks(ticket('GH-12'), repos, pulls).pulls.map((p) => [p.number, p.branchKnown]),
    ).toEqual([
      [40, true],
      [41, false],
    ]);
  });
});

describe("GitHub's own links", () => {
  const issue = {
    ref: { source: 'github', id: 'GH-12' },
    url: 'https://github.com/example-owner/web/issues/12',
    projectIds: ['web'],
  } as const;
  const linkedRepos: ProjectBranches[] = [
    {
      projectId: 'web',
      github: 'example-owner/web',
      baseBranch: 'main',
      branches: [
        { name: 'main', local: true, remote: true },
        { name: '12-empty-list', local: false, remote: true },
        { name: '120-other', local: true, remote: false },
        { name: 'fix/12-columns', local: true, remote: false },
      ],
    },
    {
      projectId: 'docs',
      github: 'example-owner/docs',
      branches: [{ name: '12-unrelated', local: true, remote: false }],
    },
  ];

  it('links the branch GitHub makes for the issue, in its own repository only', () => {
    expect(ticketLinks(issue, linkedRepos, []).branches.map((b) => b.name)).toEqual([
      '12-empty-list',
    ]);
  });

  it('links a pull request that closes the issue', () => {
    const closing = {
      ...pull(44, 'patch-3', 'Fix the empty list'),
      closes: ['https://github.com/example-owner/web/issues/12'],
    };
    const other = {
      ...pull(45, 'patch-4', 'Other'),
      closes: ['https://github.com/example-owner/docs/issues/12'],
    };
    expect(ticketLinks(issue, linkedRepos, [closing, other]).pulls.map((p) => p.number)).toEqual([
      44,
    ]);
    expect(unlinked([issue], linkedRepos, [closing, other]).pulls.map((p) => p.number)).toEqual([
      45,
    ]);
  });

  it('counts those branches as linked', () => {
    expect(unlinked([issue], linkedRepos, []).branches.map((b) => b.name)).toEqual([
      '120-other',
      'fix/12-columns',
      '12-unrelated',
    ]);
  });
});

describe('unlinked', () => {
  it('lists branches without a ticket, never a base branch', () => {
    const lone = unlinked([ticket('GH-12'), ticket('GH-120')], repos, [pull(50, 'spike/cache')]);
    expect(lone.branches).toEqual([
      { projectId: 'web', name: 'spike/cache', local: true, remote: false },
    ]);
    expect(lone.pulls.map((p) => p.number)).toEqual([50]);
  });
});
