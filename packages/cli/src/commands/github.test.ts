import { describe, expect, it } from 'vitest';

import { GH_ISSUE_FIELDS, GH_PULL_FIELDS } from '@dranops/core';

import { run } from '../index.js';
import { testContext, type TestContext, type TestSetup } from '../testing.js';

async function ok(ctx: TestContext, ...argv: string[]): Promise<string[]> {
  ctx.lines.length = 0;
  const code = await run(argv, ctx);
  if (code !== 0) throw new Error(`exit ${String(code)}: ${ctx.errors.join(' / ')}`);
  return [...ctx.lines];
}

async function refused(ctx: TestContext, ...argv: string[]): Promise<string> {
  ctx.errors.length = 0;
  ctx.lines.length = 0;
  expect(await run(argv, ctx)).toBe(1);
  return ctx.errors.join(' / ');
}

const REPO = 'example-owner/web-shop';

const issue = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Issue ${String(number)}`,
  body: '',
  state: 'OPEN',
  labels: [],
  assignees: [],
  milestone: null,
  url: `https://github.com/${REPO}/issues/${String(number)}`,
  createdAt: '2025-12-01T00:00:00Z',
  updatedAt: '2025-12-02T00:00:00Z',
  ...extra,
});

const openArgs = `issue list --repo ${REPO} --state open --limit 1000 --json ${GH_ISSUE_FIELDS}`;
const closedArgs = `issue list --repo ${REPO} --state closed --limit 100 --json ${GH_ISSUE_FIELDS}`;
const pullArgs = `pr list --repo ${REPO} --state all --limit 300 --json ${GH_PULL_FIELDS}`;

function answers(open: unknown[], closed: unknown[] = [], pulls: unknown[] = []) {
  return {
    [openArgs]: JSON.stringify(open),
    [closedArgs]: JSON.stringify(closed),
    [pullArgs]: JSON.stringify(pulls),
    'api user --jq .login': 'user-a\n',
  };
}

async function linked(setup: TestSetup = {}): Promise<TestContext> {
  const ctx = testContext({
    folders: ['/work/web-shop'],
    repos: { 'host /work/web-shop': '/work/web-shop' },
    branches: { 'host /work/web-shop': 'main' },
    remotes: { 'host /work/web-shop': `git@github.com:${REPO}.git` },
    ...setup,
  });
  await ok(ctx, 'project', 'add', '/work/web-shop', '--key', 'WEB');
  return ctx;
}

describe('project set --github', () => {
  it('reads the repository from origin and picks a key of its own, without network', async () => {
    const ctx = await linked();
    expect(await ok(ctx, 'project', 'set', 'web', '--github', 'origin')).toEqual([
      `WEB takes its tickets from GitHub ${REPO} too: issue 12 is WEBSHO-12. Read them with: dranops ticket sync WEB`,
    ]);
    expect(ctx.ghCalls).toEqual([]);
    expect(await ok(ctx, 'project', 'show', 'web')).toContain(
      `  github       ${REPO} (tickets WEBSHO-<n>)`,
    );
  });

  it('takes a key given, refuses one in use, and unlinks', async () => {
    const ctx = await linked();
    expect(
      await refused(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'WEB'),
    ).toBe('The key WEB is already used.');
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'gh');
    expect(await ok(ctx, 'project', 'set', 'web', '--github', 'none')).toEqual([
      'WEB is no longer linked to GitHub.',
    ]);
  });

  it('refuses an origin that is not on GitHub', async () => {
    const ctx = await linked({ remotes: { 'host /work/web-shop': 'https://example.com/r.git' } });
    expect(await refused(ctx, 'project', 'set', 'web', '--github', 'origin')).toBe(
      'origin is not on GitHub: https://example.com/r.git',
    );
  });
});

describe('ticket sync', () => {
  async function synced(open: unknown[], closed: unknown[] = [], pulls: unknown[] = []) {
    const ctx = await linked({ gh: answers(open, closed, pulls) });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    return ctx;
  }

  it('reads issues and pull requests, then lists them with the age of the list', async () => {
    const ctx = await synced(
      [issue(12, { labels: [{ name: 'bug' }], assignees: [{ login: 'user-a' }] }), issue(13)],
      [issue(3, { state: 'CLOSED' })],
      [
        {
          number: 40,
          title: 'GH-12: fix',
          state: 'OPEN',
          headRefName: 'feat/GH-12_fix',
          isDraft: false,
          url: 'u',
          updatedAt: 'd',
        },
      ],
    );
    expect(await ok(ctx, 'ticket', 'sync')).toEqual([
      `WEB: 3 issue(s) and 1 pull request(s) read from ${REPO}.`,
    ]);
    expect(await ok(ctx, 'ticket', 'list')).toEqual([
      'ID     STATE  PROJECTS  TITLE',
      'GH-12  open   WEB       Issue 12',
      'GH-13  open   WEB       Issue 13',
      '1 hidden by "state:open" (--all shows them).',
      `WEB (GitHub ${REPO}): synced 0s ago.`,
    ]);
    expect(await ok(ctx, 'ticket', 'show', 'gh-12')).toEqual([
      'GH-12  Issue 12',
      '  state     open',
      '  projects  WEB',
      `  source    GitHub https://github.com/${REPO}/issues/12`,
      '  labels    bug',
      '  assigned  user-a',
      '  updated   2025-12-02T00:00:00Z',
      '  pulls     WEB #40 (open, branch not here) GH-12: fix',
      '  git could not read the repository of WEB.',
    ]);
  });

  it('keeps what it had when gh fails, and says the list did not come back empty', async () => {
    const ctx = await synced([issue(12)]);
    await ok(ctx, 'ticket', 'sync');
    const failing = {
      ...answers([]),
      [openArgs]: { error: 'gh failed. Windows: HTTP 401: Bad credentials' },
    };
    const broken = testContext({ gh: failing });
    broken.store.files.clear();
    for (const [name, text] of ctx.store.files) broken.store.files.set(name, text);
    expect(await refused(broken, 'ticket', 'sync', 'web')).toBe(
      'WEB: gh failed. Windows: HTTP 401: Bad credentials\nThe tickets shown stay as last synced; nothing was read as empty.',
    );
    expect(await ok(broken, 'ticket', 'list')).toEqual([
      'ID     STATE  PROJECTS  TITLE',
      'GH-12  open   WEB       Issue 12',
      `WEB (GitHub ${REPO}): synced 0s ago.`,
      '  The last sync failed 0s ago: gh failed. Windows: HTTP 401: Bad credentials',
    ]);
  });

  it('says a project that was never synced is, and that none is linked', async () => {
    const plain = await linked();
    expect(await ok(plain, 'ticket', 'sync')).toEqual([
      'No project is linked to GitHub, Linear or Asana. Link one with: dranops project set <project> --github origin (or --linear <team key>, --asana <project>)',
    ]);
    const ctx = await synced([]);
    expect((await ok(ctx, 'ticket', 'list')).at(-1)).toBe(
      `WEB (GitHub ${REPO}): never synced. Read its issues with: dranops ticket sync WEB`,
    );
  });

  it('runs gh for a WSL project with the project environment', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: ['\\\\wsl.localhost\\Ubuntu\\home\\user\\shop'],
      repos: { 'wsl:Ubuntu /home/user/shop': '/home/user/shop' },
      gh: answers([]),
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/shop', '--key', 'WEB');
    await ok(ctx, 'project', 'set', 'web', '--github', REPO);
    await ok(ctx, 'ticket', 'sync');
    expect(ctx.ghCalls[0]).toBe(`wsl:Ubuntu: ${openArgs}`);
  });
});

describe('ticket list filters', () => {
  async function three(): Promise<TestContext> {
    const ctx = await linked({
      gh: answers([
        issue(1, { labels: [{ name: 'bug' }], assignees: [{ login: 'user-a' }] }),
        issue(2, { labels: [{ name: 'bug' }, { name: 'wontfix' }] }),
        issue(3, { labels: [{ name: 'docs' }] }),
      ]),
    });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    return ctx;
  }

  it('remembers a filter given, per list, and shows everything with --all', async () => {
    const ctx = await three();
    const first = await ok(
      ctx,
      'ticket',
      'list',
      '--project',
      'web',
      '--filter',
      'label:bug -label:wontfix',
    );
    expect(first.slice(1, 3)).toEqual([
      'GH-1  open   WEB       Issue 1',
      '2 hidden by "label:bug -label:wontfix" (--all shows them).',
    ]);
    // Remembered for that list, not for the list of all projects.
    expect((await ok(ctx, 'ticket', 'list', '--project', 'web')).slice(1, 3)).toEqual(
      first.slice(1, 3),
    );
    expect(await ok(ctx, 'ticket', 'list')).toHaveLength(5);
    expect(await ok(ctx, 'ticket', 'list', '--project', 'web', '--all')).toHaveLength(5);
  });

  it('reads assignee:@me as the login gh gave', async () => {
    const ctx = await three();
    expect((await ok(ctx, 'ticket', 'list', '--filter', 'assignee:@me')).slice(1, 2)).toEqual([
      'GH-1  open   WEB       Issue 1',
    ]);
  });

  it('refuses a filter it cannot read', async () => {
    const ctx = await three();
    expect(await refused(ctx, 'ticket', 'list', '--filter', 'owner:x')).toBe(
      'Unknown filter "owner:" (state, label, assignee, milestone, source).',
    );
  });
});

describe('GitHub tickets', () => {
  it('closes and reopens an issue on GitHub, and leaves its text to GitHub', async () => {
    const ctx = await linked({
      gh: {
        ...answers([issue(12)]),
        [`issue close 12 --repo ${REPO}`]: '',
        [`issue reopen 12 --repo ${REPO}`]: '',
      },
    });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    expect(await ok(ctx, 'ticket', 'close', 'GH-12')).toEqual(['Closed GH-12 on GitHub.']);
    expect(ctx.ghCalls.at(-1)).toBe(`host: issue close 12 --repo ${REPO}`);
    expect(await refused(ctx, 'ticket', 'close', 'GH-12')).toBe('GH-12 is already closed.');
    expect(await ok(ctx, 'ticket', 'reopen', 'GH-12')).toEqual(['Reopened GH-12 on GitHub.']);
    expect(await refused(ctx, 'ticket', 'edit', 'GH-12', '--title', 'x')).toBe(
      'GH-12 is a GitHub issue: change its title or text on GitHub.',
    );
  });

  it('refuses to change an issue of a project no longer linked', async () => {
    const ctx = await linked({ gh: answers([issue(12)]) });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    expect(await ok(ctx, 'project', 'set', 'web', '--github', 'none')).toEqual([
      'WEB is no longer linked to GitHub; its 1 GitHub ticket(s) stay as last synced.',
    ]);
    expect(await refused(ctx, 'ticket', 'close', 'GH-12')).toBe(
      'GH-12 is a GitHub issue of a project no longer linked to GitHub: change it on GitHub.',
    );
  });
});

describe('ticket show with its links', () => {
  it('shows the branches, local or on origin only, the pull requests and the instances', async () => {
    const ctx = await linked({
      gitStates: {
        'host /work/web-shop': {
          current: 'main',
          tracked: 0,
          untracked: 0,
          baseBranch: 'main',
          hasRemote: true,
          branches: [
            { name: 'main', local: true, remote: true },
            { name: 'feat/GH-12_fix', local: true, remote: true },
            { name: 'fix/gh-12-retry', local: false, remote: true },
            { name: 'spike/other', local: true, remote: false },
          ],
          fetchedAt: '2025-12-31T00:00:00Z',
        },
      },
      gh: answers(
        [issue(12)],
        [],
        [
          {
            number: 40,
            title: 'GH-12: fix',
            state: 'OPEN',
            headRefName: 'feat/GH-12_fix',
            isDraft: true,
            url: `https://github.com/${REPO}/pull/40`,
            updatedAt: 'd',
          },
        ],
      ),
      wslAgents: {},
    });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    await ok(ctx, 'start', '--ticket', 'GH-12', '--branch', 'feat/GH-12_fix');
    expect((await ok(ctx, 'ticket', 'show', 'GH-12')).slice(5)).toEqual([
      '  branches  WEB feat/GH-12_fix (local and origin)',
      '            WEB fix/gh-12-retry (origin only)',
      '  pulls     WEB #40 (open, draft) GH-12: fix',
      '  instances id-2 active /work/web-shop on feat/GH-12_fix',
    ]);
    const shown = JSON.parse((await ok(ctx, 'ticket', 'show', 'GH-12', '--json')).join('\n')) as {
      branches: unknown[];
      pullRequests: { number: number; branchKnown: boolean }[];
      instances: { state: string }[];
    };
    expect(shown.branches).toHaveLength(2);
    expect(shown.pullRequests).toEqual([
      expect.objectContaining({ number: 40, branchKnown: true }),
    ]);
    expect(shown.instances).toEqual([expect.objectContaining({ state: 'active' })]);
  });
});

describe('ticket show for a project in WSL', () => {
  it('does not read a stopped distribution, which would start it', async () => {
    const ctx = testContext({
      distros: ['Ubuntu'],
      folders: ['\\\\wsl.localhost\\Ubuntu\\home\\user\\shop'],
      repos: { 'wsl:Ubuntu /home/user/shop': '/home/user/shop' },
    });
    await ok(ctx, 'project', 'add', '--wsl', 'Ubuntu', '/home/user/shop', '--key', 'SHOP');
    await ok(ctx, 'ticket', 'add', '--project', 'shop', '--title', 'One');
    ctx.setDistros([]);
    expect((await ok(ctx, 'ticket', 'show', 'SHOP-1')).at(-1)).toBe(
      '  Ubuntu is stopped: the branches of SHOP are not read, so as not to start it.',
    );
  });
});

describe('start on a GitHub ticket', () => {
  it('leaves out branches merged, and the branch of a pull request closed unmerged', async () => {
    const ctx = await linked({
      gitStates: {
        'host /work/web-shop': {
          current: 'main',
          tracked: 0,
          untracked: 0,
          baseBranch: 'main',
          hasRemote: true,
          branches: [
            { name: 'main', local: true, remote: true },
            { name: 'feat/GH-12_fix', local: true, remote: true },
            { name: 'fix/GH-12-retry', local: false, remote: true },
            { name: 'feat/GH-12_first', local: true, remote: true },
          ],
          merged: ['feat/GH-12_first'],
          fetchedAt: '2025-12-31T00:00:00Z',
        },
      },
      gh: answers(
        [issue(12)],
        [],
        [
          {
            number: 41,
            title: 'GH-12: retry',
            state: 'CLOSED',
            headRefName: 'fix/GH-12-retry',
            isDraft: false,
            url: `https://github.com/${REPO}/pull/41`,
            updatedAt: 'd',
          },
        ],
      ),
      wslAgents: {},
    });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    expect(await ok(ctx, 'start', '--ticket', 'GH-12')).toContain('On branch feat/GH-12_fix.');
  });
});

describe("ticket show with GitHub's own links", () => {
  it('shows the branch GitHub made for the issue and the pull request that closes it', async () => {
    const ctx = await linked({
      gitStates: {
        'host /work/web-shop': {
          current: 'main',
          tracked: 0,
          untracked: 0,
          baseBranch: 'main',
          hasRemote: true,
          branches: [
            { name: 'main', local: true, remote: true },
            { name: '12-empty-list', local: false, remote: true },
          ],
          fetchedAt: '2025-12-31T00:00:00Z',
        },
      },
      gh: answers(
        [issue(12)],
        [],
        [
          {
            number: 44,
            title: 'Fix the empty list',
            state: 'OPEN',
            headRefName: '12-empty-list',
            isDraft: false,
            url: `https://github.com/${REPO}/pull/44`,
            updatedAt: 'd',
            closingIssuesReferences: [{ number: 12, url: `https://github.com/${REPO}/issues/12` }],
          },
        ],
      ),
    });
    await ok(ctx, 'project', 'set', 'web', '--github', REPO, '--ticket-key', 'GH');
    await ok(ctx, 'ticket', 'sync');
    expect((await ok(ctx, 'ticket', 'show', 'GH-12')).slice(-2)).toEqual([
      '  branches  WEB 12-empty-list (origin only)',
      '  pulls     WEB #44 (open) Fix the empty list',
    ]);
    expect(await ok(ctx, 'start', '--ticket', 'GH-12')).toContain(
      'On branch 12-empty-list (from origin).',
    );
  });
});
