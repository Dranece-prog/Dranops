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
  expect(await run(argv, ctx)).toBe(1);
  return ctx.errors.join(' / ');
}

function twoProjects(): TestContext {
  return testContext({
    folders: ['/work/web-shop/src', '/work/api'],
    repos: { 'host /work/web-shop/src': '/work/web-shop', 'host /work/api': '/work/api' },
    branches: { 'host /work/web-shop': 'main' },
  });
}

describe('project commands', () => {
  it('adds a project at the repository root with its base branch', async () => {
    const ctx = twoProjects();
    expect(await ok(ctx, 'project', 'add', '/work/web-shop/src')).toEqual([
      'Using the repository root: /work/web-shop',
      'Added project WEBSHO (web-shop).',
    ]);
    expect(await ok(ctx, 'project', 'show', 'websho')).toEqual([
      'WEBSHO  web-shop',
      '  environment  host',
      '  path         /work/web-shop',
      '  base branch  main',
      '  created      2026-01-01T00:00:00.000Z',
    ]);
  });

  it('lists projects as a table, or says how to add one', async () => {
    const ctx = twoProjects();
    expect(await ok(ctx, 'project', 'list')).toEqual([
      'No projects yet. Add one with: dranops project add <folder>',
    ]);
    await ok(ctx, 'project', 'add', '/work/web-shop/src', '--key', 'WEB');
    await ok(ctx, 'project', 'add', '/work/api');
    expect(await ok(ctx, 'project', 'list')).toEqual([
      'KEY  NAME      ENV   PATH',
      'WEB  web-shop  host  /work/web-shop',
      'API  api       host  /work/api',
    ]);
  });

  it('refuses a folder that does not exist', async () => {
    expect(await refused(twoProjects(), 'project', 'add', '/nowhere')).toBe(
      'Not a folder: /nowhere',
    );
  });

  it('removes a project only when it has no open tickets, unless forced', async () => {
    const ctx = twoProjects();
    await ok(ctx, 'project', 'add', '/work/api');
    await ok(ctx, 'ticket', 'add', '--project', 'api', '--title', 'Rate limit');
    expect(await refused(ctx, 'project', 'remove', 'api')).toBe(
      'Project API has 1 open ticket(s) (API-1); close them or force the removal.',
    );
    expect(await ok(ctx, 'project', 'remove', 'api', '--force')).toEqual([
      'Removed project API (api).',
    ]);
  });
});

describe('ticket commands', () => {
  async function withProjects(): Promise<TestContext> {
    const ctx = twoProjects();
    await ok(ctx, 'project', 'add', '/work/web-shop/src', '--key', 'WEB');
    await ok(ctx, 'project', 'add', '/work/api');
    return ctx;
  }

  it('creates, lists and shows a ticket spanning two projects', async () => {
    const ctx = await withProjects();
    expect(
      await ok(
        ctx,
        'ticket',
        'add',
        '--project',
        'web',
        '--project',
        'api',
        '--title',
        'Checkout fails',
        '--body',
        'Steps:\nopen cart',
      ),
    ).toEqual(['Created WEB-1: Checkout fails']);
    expect(await ok(ctx, 'ticket', 'list')).toEqual([
      'ID     STATE  PROJECTS  TITLE',
      'WEB-1  open   WEB,API   Checkout fails',
    ]);
    expect(await ok(ctx, 'ticket', 'show', 'web-1')).toEqual([
      'WEB-1  Checkout fails',
      '  state     open',
      '  projects  WEB,API',
      '  updated   2026-01-01T00:00:00.000Z',
      '  git could not read the repository of WEB.',
      '  git could not read the repository of API.',
      '',
      '  Steps:',
      '  open cart',
    ]);
  });

  it('filters by project and state, and closes and reopens', async () => {
    const ctx = await withProjects();
    await ok(ctx, 'ticket', 'add', '--project', 'web', '--title', 'One');
    await ok(ctx, 'ticket', 'add', '--project', 'api', '--title', 'Two');
    expect(await ok(ctx, 'ticket', 'close', 'WEB-1')).toEqual(['Closed WEB-1.']);
    expect((await ok(ctx, 'ticket', 'list')).slice(1)).toEqual([
      'API-1  open   API       Two',
      '1 hidden by "state:open" (--all shows them).',
    ]);
    expect(
      (await ok(ctx, 'ticket', 'list', '--state', 'all', '--project', 'web')).slice(1),
    ).toEqual(['WEB-1  closed  WEB       One']);
    expect(await refused(ctx, 'ticket', 'close', 'WEB-1')).toBe('WEB-1 is already closed.');
    expect(await ok(ctx, 'ticket', 'reopen', 'WEB-1')).toEqual(['Reopened WEB-1.']);
  });

  it('edits a ticket and keeps at least one project', async () => {
    const ctx = await withProjects();
    await ok(ctx, 'ticket', 'add', '--project', 'web', '--title', 'One');
    expect(
      await ok(ctx, 'ticket', 'edit', 'WEB-1', '--add-project', 'api', '--title', 'Renamed'),
    ).toEqual(['Updated WEB-1.']);
    expect((await ok(ctx, 'ticket', 'list')).slice(1)).toEqual(['WEB-1  open   WEB,API   Renamed']);
    expect(
      await refused(
        ctx,
        'ticket',
        'edit',
        'WEB-1',
        '--remove-project',
        'web',
        '--remove-project',
        'api',
      ),
    ).toBe('A ticket needs at least one project.');
  });

  it('outputs JSON that parses', async () => {
    const ctx = await withProjects();
    await ok(ctx, 'ticket', 'add', '--project', 'api', '--title', 'One');
    const parsed: unknown = JSON.parse((await ok(ctx, 'ticket', 'list', '--json')).join('\n'));
    expect(parsed).toMatchObject([{ ref: { id: 'API-1' }, title: 'One' }]);
  });

  it('reports a corrupt store instead of overwriting it', async () => {
    const ctx = await withProjects();
    ctx.store.files.set('tickets', '{ broken');
    expect(await refused(ctx, 'ticket', 'add', '--project', 'api', '--title', 'x')).toBe(
      'tickets: not valid JSON',
    );
    expect(ctx.store.files.get('tickets')).toBe('{ broken');
  });
});

describe('WSL projects', () => {
  const UNC_SRC = String.raw`\\wsl.localhost\Ubuntu\home\user\app\src`;

  function withWsl(distros: string[] = ['Ubuntu']): TestContext {
    return testContext({
      distros,
      folders: [UNC_SRC, String.raw`\\wsl.localhost\Ubuntu\home\user\app`],
      repos: { 'wsl:Ubuntu /home/user/app/src': '/home/user/app' },
      branches: { 'wsl:Ubuntu /home/user/app': 'main' },
    });
  }

  it('registers a folder given as a UNC path, with git run in the distribution', async () => {
    const ctx = withWsl();
    expect(await ok(ctx, 'project', 'add', UNC_SRC)).toEqual([
      'Using the repository root: /home/user/app',
      'Added project APP (app) in wsl:Ubuntu.',
    ]);
    expect(await ok(ctx, 'project', 'show', 'app')).toEqual([
      'APP  app',
      '  environment  wsl:Ubuntu',
      '  path         /home/user/app',
      '  base branch  main',
      "  agent side   auto (the distribution's agent CLI if it has one)",
      '  created      2026-01-01T00:00:00.000Z',
    ]);
  });

  it('gives the same project with --wsl, whatever the letter case of the distribution', async () => {
    const ctx = withWsl();
    await ok(ctx, 'project', 'add', '--wsl', 'ubuntu', '/home/user/app/src');
    expect(await ok(ctx, 'project', 'list')).toEqual([
      'KEY  NAME  ENV         PATH',
      'APP  app   wsl:Ubuntu  /home/user/app',
    ]);
    expect(await refused(ctx, 'project', 'add', UNC_SRC, '--name', 'again')).toBe(
      'This folder is already registered as project "app".',
    );
  });

  it('refuses a stopped distribution instead of starting it', async () => {
    expect(await refused(withWsl([]), 'project', 'add', UNC_SRC)).toBe(
      'The WSL distribution "Ubuntu" is not running. Start it (wsl -d Ubuntu) and try again.',
    );
  });

  it('wants an absolute Linux path with --wsl', async () => {
    const ctx = withWsl();
    expect(await run(['project', 'add', '--wsl', 'Ubuntu', 'app'], ctx)).toBe(2);
  });
});
