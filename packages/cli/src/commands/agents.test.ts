import os from 'node:os';
import path from 'node:path';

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

const USER = path.join(os.homedir(), '.claude', 'agents');
const API = path.join('/work/api', '.claude', 'agents');

const file = (name: string, description: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\nPrompt of ${name}.\n`;

async function withApi(agentFiles: Record<string, string> = {}): Promise<TestContext> {
  const ctx = testContext({ folders: ['/work/api'], agentFiles });
  await ok(ctx, 'project', 'add', '/work/api');
  return ctx;
}

describe('agent list', () => {
  it("lists the user's agents and each project's, with what they do", async () => {
    const ctx = await withApi({
      [path.join(USER, 'tester.md')]: file('tester', 'Runs the tests.', 'model: haiku\n'),
      [path.join(API, 'api-developer.md')]: file('api-developer', 'Develops the API.'),
      [path.join(API, 'parts', 'db.md')]: file('db', 'Owns the schema.', 'dranopsFolder: src/db\n'),
      [path.join(API, 'broken.md')]: 'No front matter here.',
    });
    expect(await ok(ctx, 'agent', 'list')).toEqual([
      'user',
      '  tester  Runs the tests.  (haiku)',
      'API',
      '  api-developer  Develops the API.',
      '  db  Owns the schema.  (part: src/db)',
      `  ${path.join(API, 'broken.md')} is skipped by the agent CLI: no front matter (a block between two --- lines at the top)`,
    ]);
  });

  it('says when a project has none', async () => {
    const ctx = await withApi();
    expect(await ok(ctx, 'agent', 'list', '--project', 'API')).toEqual(['API', '  (none)']);
  });
});

describe('agent create', () => {
  it("creates a project's agent, then refuses to overwrite it", async () => {
    const ctx = await withApi();
    expect(
      await ok(
        ctx,
        'agent',
        'create',
        'api-developer',
        '--project',
        'API',
        '--description',
        'Develops the API.',
        '--prompt',
        'You develop the API.',
        '--tools',
        'Read,Edit, Bash',
        '--model',
        'sonnet',
      ),
    ).toEqual([`Created api-developer in ${path.join(API, 'api-developer.md')}.`]);
    expect(ctx.agentFiles[path.join(API, 'api-developer.md')]).toBe(
      [
        '---',
        'name: api-developer',
        'description: Develops the API.',
        'tools: Read, Edit, Bash',
        'model: sonnet',
        '---',
        '',
        'You develop the API.',
        '',
      ].join('\n'),
    );
    expect(
      await refused(
        ctx,
        'agent',
        'create',
        'api-developer',
        '--project',
        'API',
        '--description',
        'x',
        '--prompt',
        'y',
      ),
    ).toBe(
      'API has an agent api-developer already: change it with "dranops agent edit api-developer --project API".',
    );
  });

  it('creates an agent for a part of a project, and a user agent', async () => {
    const ctx = await withApi();
    await ok(
      ctx,
      'agent',
      'create',
      'db',
      '--project',
      'API',
      '--folder',
      'src/db',
      '--description',
      'Owns the schema.',
      '--prompt',
      'Mind the migrations.',
    );
    expect(ctx.agentFiles[path.join(API, 'db.md')]).toContain('dranopsFolder: src/db\n');
    await ok(
      ctx,
      'agent',
      'create',
      'tester',
      '--description',
      'Runs the tests.',
      '--prompt',
      'Run them.',
    );
    expect(Object.keys(ctx.agentFiles)).toContain(path.join(USER, 'tester.md'));
  });

  it('refuses a name the agent CLI would not take, or a part without its project', async () => {
    const ctx = await withApi();
    expect(
      await refused(ctx, 'agent', 'create', 'Api', '--description', 'x', '--prompt', 'y'),
    ).toBe(
      'An agent name is lower-case letters, digits and hyphens, starting with a letter: "Api" is not.',
    );
    expect(Object.keys(ctx.agentFiles)).toEqual([]);
    ctx.errors.length = 0;
    expect(
      await run(
        ['agent', 'create', 'db', '--folder', 'src', '--description', 'x', '--prompt', 'y'],
        ctx,
      ),
    ).toBe(2);
  });
});

describe('agent edit', () => {
  it('changes only what is given, and keeps fields Dranops does not know', async () => {
    const before = file('tester', 'Runs the tests.', 'color: green\nmodel: haiku\n');
    const ctx = await withApi({ [path.join(USER, 'tester.md')]: before });
    expect(await ok(ctx, 'agent', 'edit', 'tester', '--model', 'sonnet')).toEqual([
      `Changed tester in ${path.join(USER, 'tester.md')}.`,
    ]);
    expect(ctx.agentFiles[path.join(USER, 'tester.md')]).toBe(
      '---\nname: tester\ndescription: Runs the tests.\nmodel: sonnet\ncolor: green\n---\n\nPrompt of tester.\n',
    );
  });

  it('refuses an agent that does not exist, and an edit that changes nothing', async () => {
    const ctx = await withApi({
      [path.join(USER, 'tester.md')]: file('tester', 'Runs the tests.'),
    });
    expect(await refused(ctx, 'agent', 'edit', 'nobody', '--model', 'opus')).toBe(
      "No agent nobody among the user's agents.",
    );
    expect(await refused(ctx, 'agent', 'edit', 'tester')).toBe(
      'Nothing to change: give --description, --prompt, --prompt-file, --tools or --model.',
    );
  });

  it('refuses when the file changed while it was being edited', async () => {
    const ctx = await withApi({
      [path.join(USER, 'tester.md')]: file('tester', 'Runs the tests.'),
    });
    ctx.onAgentFileRead = (f) => {
      ctx.agentFiles[f] = file('tester', 'Changed by someone else.');
    };
    expect(await refused(ctx, 'agent', 'edit', 'tester', '--model', 'opus')).toBe(
      `${path.join(USER, 'tester.md')} changed while it was being edited: nothing was written.`,
    );
  });
});

describe('agent proposals', () => {
  it('lists the agents worth creating, then creates one as proposed', async () => {
    const ctx = await withApi();
    expect(await ok(ctx, 'agent', 'proposals')).toEqual([
      'API  api-developer  Develops in the project api (/work/api): reads its code, changes it and runs its tests.',
      'user  project-manager  Manages the work on a ticket: splits it into steps and hands each to the agent that fits (project, part of a project or skill agents).',
      'user  security-reviewer  Reviews a change for security: secrets, injections, permissions and unsafe input.',
      'user  tester  Writes and runs the tests of a change, and says what fails and why.',
      'user  documenter  Keeps the documentation in line with the code: user guides, comments, change notes.',
      'user  orchestrator  Manages Dranops as a whole: answers about projects, tickets and sessions, and proposes what to start. Never implements.',
      'user  master  Coordinates the instances working on the tickets of one feature, and is the user’s single contact for it. Never implements.',
      'user  support  Helps the user handle a support request: guides the diagnosis and proposes the commands the user runs on servers or locally. Never runs a command itself.',
      'Create one with: dranops agent create <name> --proposed [--project <key>]',
    ]);
    await ok(ctx, 'agent', 'create', 'api-developer', '--project', 'API', '--proposed');
    expect(ctx.agentFiles[path.join(API, 'api-developer.md')]).toContain(
      'You develop in the project api.',
    );
    expect(await ok(ctx, 'agent', 'proposals', '--project', 'API')).toEqual([
      'Nothing to propose for API.',
    ]);
  });

  it('creates a role’s definition as proposed, on the model of the role, with no tools listed', async () => {
    const ctx = await withApi();
    await ok(ctx, 'agent', 'create', 'master', '--proposed');
    const text = ctx.agentFiles[path.join(USER, 'master.md')] ?? '';
    expect(text).toContain('model: sonnet');
    expect(text).not.toMatch(/^tools:/m);
    expect(text).toContain('list_children');
  });
});

describe('agent show', () => {
  it('prints the definition', async () => {
    const ctx = await withApi({
      [path.join(API, 'db.md')]: file(
        'db',
        'Owns the schema.',
        'dranopsFolder: src/db\ntools: Read\n',
      ),
    });
    expect(await ok(ctx, 'agent', 'show', 'db', '--project', 'API')).toEqual([
      'db  Owns the schema.',
      `  file    ${path.join(API, 'db.md')}`,
      '  part    src/db',
      '  tools   Read',
      '',
      '  Prompt of db.',
    ]);
  });
});

describe('agent list and proposals for the desktop app', () => {
  it('print JSON', async () => {
    const ctx = await withApi({
      [path.join(USER, 'tester.md')]: file('tester', 'Runs the tests.', 'tools: Read\n'),
      [path.join(API, 'broken.md')]: 'No front matter here.',
    });
    expect(JSON.parse((await ok(ctx, 'agent', 'list', '--json')).join('\n'))).toEqual({
      places: [
        {
          label: 'user',
          agents: [
            {
              name: 'tester',
              description: 'Runs the tests.',
              tools: ['Read'],
              prompt: 'Prompt of tester.',
              file: path.join(USER, 'tester.md'),
            },
          ],
          skipped: [],
        },
        {
          label: 'API',
          project: 'API',
          agents: [],
          skipped: [
            {
              file: path.join(API, 'broken.md'),
              reason: 'no front matter (a block between two --- lines at the top)',
            },
          ],
        },
      ],
    });
    const proposals = JSON.parse((await ok(ctx, 'agent', 'proposals', '--json')).join('\n')) as {
      name: string;
      project?: string;
    }[];
    expect(proposals.map((p) => [p.project ?? 'user', p.name])).toEqual([
      ['API', 'api-developer'],
      ['user', 'project-manager'],
      ['user', 'security-reviewer'],
      ['user', 'documenter'],
      ['user', 'orchestrator'],
      ['user', 'master'],
      ['user', 'support'],
    ]);
    expect(proposals[0]).toMatchObject({
      reason: 'project',
      prompt: expect.stringContaining('api') as string,
    });
  });
});
