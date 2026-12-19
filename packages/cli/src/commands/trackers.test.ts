import { describe, expect, it } from 'vitest';

import { trackerPrompt, trackerTools, type TrackerLink } from '@dranops/core';
import { trackerReadArguments } from '@dranops/agent-claude';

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

/** What the agent CLI prints with `--output-format json`, around a reply. */
const printed = (reply: unknown) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: typeof reply === 'string' ? reply : JSON.stringify(reply),
  });

// Fabricated, in the shape the request asks for.
const issue = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Issue ${id}`,
  description: '',
  done: false,
  labels: [],
  assignees: [],
  url: `https://linear.example.com/issue/${id}`,
  createdAt: '2025-12-01T00:00:00Z',
  updatedAt: '2025-12-02T00:00:00Z',
  ...extra,
});

const task = (gid: string, extra: Record<string, unknown> = {}) => ({
  ...issue(gid, { url: `https://asana.example.com/task/${gid}` }),
  title: `Task ${gid}`,
  ...extra,
});

async function project(setup: TestSetup = {}): Promise<TestContext> {
  const ctx = testContext({
    folders: ['/work/web-shop'],
    repos: { 'host /work/web-shop': '/work/web-shop' },
    branches: { 'host /work/web-shop': 'main' },
    ...setup,
  });
  await ok(ctx, 'project', 'add', '/work/web-shop', '--key', 'WEB');
  return ctx;
}

describe('project set --linear and --asana', () => {
  it('links a Linear team by its key, says where the agent reads it, and unlinks', async () => {
    const ctx = await project();
    expect(await ok(ctx, 'project', 'set', 'web', '--linear', 'shop')).toEqual([
      'WEB takes its tickets from the Linear team SHOP too, as SHOP-<n>. Read them with: dranops ticket sync WEB',
      `The agent CLI reads them with its own Linear server, registered in ${ctx.trackerFolder}:`,
      '  claude mcp add --scope local --transport http linear https://mcp.linear.app/mcp',
      '  then sign in there with /mcp.',
    ]);
    expect(await ok(ctx, 'project', 'show', 'web')).toContain(
      '  linear       team SHOP (tickets SHOP-<n>)',
    );
    expect(ctx.trackerCalls).toEqual([]);
    expect(await ok(ctx, 'project', 'set', 'web', '--linear', 'none')).toEqual([
      'WEB is no longer linked to Linear.',
    ]);
    expect(await refused(ctx, 'project', 'set', 'web', '--asana', 'none')).toBe(
      'WEB is not linked to Asana.',
    );
  });

  it('links an Asana project with a key of its own, and refuses a key in use', async () => {
    const ctx = await project();
    expect(
      await refused(ctx, 'project', 'set', 'web', '--asana', 'Web shop', '--ticket-key', 'web'),
    ).toBe('The key WEB is already used.');
    expect(await ok(ctx, 'project', 'set', 'web', '--asana', 'Web shop')).toContain(
      'WEB takes its tickets from the Asana project "Web shop" too, as WEBSHO-<n>. Read them with: dranops ticket sync WEB',
    );
    // A Linear link takes the place of the Asana one.
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    expect(await ok(ctx, 'project', 'show', 'web')).not.toContain(
      '  asana        project "Web shop" (tickets WEBSHO-<n>)',
    );
  });

  it('refuses two links in one call and a Linear key that is not a team key', async () => {
    const ctx = await project();
    ctx.errors.length = 0;
    expect(await run(['project', 'set', 'web', '--linear', 'SHOP', '--asana', 'Web'], ctx)).toBe(2);
    expect(ctx.errors.join(' / ')).toContain('one at a time');
    expect(await refused(ctx, 'project', 'set', 'web', '--linear', 'web shop')).toContain(
      'not a Linear team key',
    );
  });
});

describe('ticket sync of Linear and Asana', () => {
  const LINEAR: TrackerLink = { service: 'linear', scope: 'SHOP', key: 'SHOP' };

  it('asks the agent CLI to read the team, then lists and shows the tickets', async () => {
    const replies = {
      linear: printed([issue('SHOP-7', { labels: ['Bug'] }), issue('SHOP-3', { done: true })]),
    };
    const ctx = await project({ trackers: replies });
    await ok(ctx, 'project', 'set', 'web', '--linear', 'shop');
    expect(await ok(ctx, 'ticket', 'sync')).toEqual([
      'WEB: 2 ticket(s) read from the Linear team SHOP.',
    ]);
    expect(ctx.trackerCalls).toEqual([
      trackerReadArguments(trackerTools('linear'), trackerPrompt(LINEAR, ctx.now())),
    ]);
    expect(await ok(ctx, 'ticket', 'list')).toEqual([
      'ID      STATE  PROJECTS  TITLE',
      'SHOP-7  open   WEB       Issue SHOP-7',
      '1 hidden by "state:open" (--all shows them).',
      'WEB (Linear team SHOP): synced 0s ago.',
    ]);
    expect(await ok(ctx, 'ticket', 'show', 'shop-7')).toEqual([
      'SHOP-7  Issue SHOP-7',
      '  state     open',
      '  projects  WEB',
      '  source    Linear https://linear.example.com/issue/SHOP-7',
      '  labels    Bug',
      '  updated   2025-12-02T00:00:00Z',
      '  git could not read the repository of WEB.',
    ]);
    expect(await ok(ctx, 'ticket', 'list', 'source:linear', '--all')).toHaveLength(4);
  });

  it('closes a ticket no longer read, and numbers Asana tasks once', async () => {
    const replies: Record<string, string> = {
      asana: printed([task('1100000000000002'), task('1100000000000001')]),
    };
    const ctx = await project({ trackers: replies });
    await ok(ctx, 'project', 'set', 'web', '--asana', 'Web shop', '--ticket-key', 'TASK');
    await ok(ctx, 'ticket', 'sync', 'web');
    replies.asana = printed([
      task('1100000000000001', { title: 'Renamed' }),
      task('1100000000000009'),
    ]);
    await ok(ctx, 'ticket', 'sync', 'web');
    expect(await ok(ctx, 'ticket', 'list', '--all')).toEqual([
      'ID      STATE   PROJECTS  TITLE',
      'TASK-1  closed  WEB       Task 1100000000000002',
      'TASK-2  open    WEB       Renamed',
      'TASK-3  open    WEB       Task 1100000000000009',
      'WEB (Asana project "Web shop"): synced 0s ago.',
    ]);
  });

  it('keeps what it had when the read fails, and says how to set the server up', async () => {
    const replies: Record<string, string | Error> = { linear: printed([issue('SHOP-1')]) };
    const ctx = await project({ trackers: replies });
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    await ok(ctx, 'ticket', 'sync');
    replies.linear = printed({ error: 'no Linear tool is connected' });
    expect(await refused(ctx, 'ticket', 'sync')).toBe(
      [
        'WEB: The agent could not read the tickets: no Linear tool is connected',
        `  Is the Linear server registered and signed in, in ${ctx.trackerFolder}? dranops doctor checks it.`,
        'The tickets shown stay as last synced; nothing was read as empty.',
      ].join('\n'),
    );
    replies.linear = new Error('The agent CLI "claude" is not on the PATH.');
    expect(await refused(ctx, 'ticket', 'sync')).toContain('not on the PATH');
    expect(await ok(ctx, 'ticket', 'list')).toEqual([
      'ID      STATE  PROJECTS  TITLE',
      'SHOP-1  open   WEB       Issue SHOP-1',
      'WEB (Linear team SHOP): synced 0s ago.',
      '  The last sync failed 0s ago: The agent CLI "claude" is not on the PATH.',
    ]);
  });

  it('says a linked project was never read, and none is linked', async () => {
    const plain = await project();
    expect(await ok(plain, 'ticket', 'sync')).toEqual([
      'No project is linked to GitHub, Linear or Asana. Link one with: dranops project set <project> --github origin (or --linear <team key>, --asana <project>)',
    ]);
    await ok(plain, 'project', 'set', 'web', '--linear', 'SHOP');
    expect((await ok(plain, 'ticket', 'list')).at(-1)).toBe(
      'WEB (Linear team SHOP): never synced. Read its tickets with: dranops ticket sync WEB',
    );
  });

  it('warns when the read reached its limit', async () => {
    const many = Array.from({ length: 250 }, (_, i) => issue(`SHOP-${String(i + 1)}`));
    const ctx = await project({ trackers: { linear: printed(many) } });
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    expect(await ok(ctx, 'ticket', 'sync')).toEqual([
      'WEB: 250 ticket(s) read from the Linear team SHOP.',
      'Warning: Only the first 250 tickets of the Linear team SHOP were read.',
    ]);
  });

  it('marks the tickets of a link moved to another service, which may then be closed here', async () => {
    const ctx = await project({
      trackers: { linear: printed([issue('SHOP-1'), issue('SHOP-2')]), asana: printed([]) },
    });
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    await ok(ctx, 'ticket', 'sync');
    expect(await ok(ctx, 'project', 'set', 'web', '--asana', 'Web shop')).toContain(
      'Its 2 open Linear ticket(s) are no longer read: they stay, marked detached. Close one with: dranops ticket close <ID>',
    );
    expect((await ok(ctx, 'ticket', 'list')).slice(0, 4)).toEqual([
      'ID      STATE           PROJECTS  TITLE',
      'SHOP-1  open, detached  WEB       Issue SHOP-1',
      'SHOP-2  open, detached  WEB       Issue SHOP-2',
      '2 open ticket(s) come from a source no project reads any more: close them with dranops ticket close <ID>.',
    ]);
    expect(await ok(ctx, 'ticket', 'show', 'SHOP-1')).toContain(
      '  source    Linear https://linear.example.com/issue/SHOP-1 (no longer read: no project links it)',
    );
    expect(await ok(ctx, 'ticket', 'close', 'SHOP-1')).toEqual([
      'Closed SHOP-1 in Dranops; Linear no longer feeds it.',
    ]);
    expect(await ok(ctx, 'ticket', 'reopen', 'SHOP-1')).toEqual([
      'Reopened SHOP-1 in Dranops; Linear no longer feeds it.',
    ]);
    // Unlinking says the same.
    await ok(ctx, 'project', 'set', 'web', '--asana', 'none');
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    expect(await ok(ctx, 'project', 'set', 'web', '--linear', 'none')).toEqual([
      'WEB is no longer linked to Linear.',
      'Its 2 open Linear ticket(s) are no longer read: they stay, marked detached. Close one with: dranops ticket close <ID>',
    ]);
  });

  it('leaves opening and closing to the service', async () => {
    const ctx = await project({ trackers: { linear: printed([issue('SHOP-1')]) } });
    await ok(ctx, 'project', 'set', 'web', '--linear', 'SHOP');
    await ok(ctx, 'ticket', 'sync');
    expect(await refused(ctx, 'ticket', 'close', 'SHOP-1')).toBe(
      'SHOP-1 is a Linear ticket: change it in Linear.',
    );
  });
});
