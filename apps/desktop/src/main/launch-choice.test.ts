import { describe, expect, it } from 'vitest';

import {
  cleanChoice,
  commandArgs,
  parsePreview,
  startArgs,
  templateArgs,
} from './launch-choice.js';

describe('cleanChoice', () => {
  it('keeps what the window may ask for, trimmed, and drops the rest', () => {
    expect(
      cleanChoice({
        project: ' API ',
        ticket: 'API-1',
        prompt: '  ',
        scope: 'review',
        effort: 'high',
        model: 'opus',
        agent: '',
        branch: 'feat/x',
        noBranch: 'yes',
        addProjects: ['DOC', 3, ' '],
        withoutProjects: 'LIB',
        extra: 'ignored',
      }),
    ).toEqual({
      project: 'API',
      ticket: 'API-1',
      scope: 'review',
      effort: 'high',
      model: 'opus',
      branch: 'feat/x',
      addProjects: ['DOC'],
    });
  });

  it('drops a scope or an effort the agent CLI would not know', () => {
    expect(cleanChoice({ scope: 'deploy', effort: 'huge', noBranch: true })).toEqual({
      noBranch: true,
    });
    expect(cleanChoice({ noManager: true })).toEqual({ noManager: true });
    expect(cleanChoice({ noManager: 'yes' })).toEqual({});
    expect(cleanChoice(null)).toEqual({});
  });
});

describe('startArgs', () => {
  it('turns every choice into its option, the full scope being the default', () => {
    expect(
      startArgs({
        project: 'API',
        ticket: 'API-1',
        scope: 'full',
        effort: 'max',
        model: 'opus',
        agent: 'reviewer',
        branch: 'feat/x',
        addProjects: ['DOC'],
        withoutProjects: ['LIB'],
        prompt: '-- a "quoted" request',
      }),
    ).toEqual([
      '--project',
      'API',
      '--ticket',
      'API-1',
      '--branch',
      'feat/x',
      '--effort',
      'max',
      '--model',
      'opus',
      '--agent',
      'reviewer',
      '--add-project',
      'DOC',
      '--without-project',
      'LIB',
      '--prompt',
      '-- a "quoted" request',
    ]);
    expect(startArgs({ project: 'API', scope: 'test', noBranch: true })).toEqual([
      '--project',
      'API',
      '--no-branch',
      '--scope',
      'test',
    ]);
    // With neither a project nor a ticket, a session of its own in a neutral folder.
    expect(startArgs({ prompt: 'Sketch a plan.' })).toEqual([
      '--free',
      '--prompt',
      'Sketch a plan.',
    ]);
    expect(startArgs({})).toEqual(['--free']);
    expect(startArgs({ ticket: 'API-1', noManager: true })).toEqual([
      '--ticket',
      'API-1',
      '--no-manager',
    ]);
  });
});

describe('a workflow on the card', () => {
  it('keeps a template and its steps’ modes and models, and drops the rest', () => {
    expect(
      cleanChoice({
        ticket: 'API-1',
        workflow: ' shipped-standard ',
        modes: ['review=human', 'plan=sometimes', 'delivery=auto', 7],
        stepModels: ['implementation=opus', 'nope', 'review='],
      }),
    ).toEqual({
      ticket: 'API-1',
      workflow: 'shipped-standard',
      modes: ['review=human', 'delivery=auto'],
      stepModels: ['implementation=opus'],
    });
  });

  it('passes the template, then each mode and model', () => {
    expect(
      startArgs({
        ticket: 'API-1',
        workflow: 'shipped-trivial',
        modes: ['review=human'],
        stepModels: ['implementation=opus', 'review=fable'],
      }),
    ).toEqual([
      '--ticket',
      'API-1',
      '--workflow',
      'shipped-trivial',
      '--mode',
      'review=human',
      '--step-model',
      'implementation=opus',
      '--step-model',
      'review=fable',
    ]);
  });
});

describe('the sessions that coordinate', () => {
  it('keeps a role, its feature and tickets, and the master of a child; drops a role that works', () => {
    expect(
      cleanChoice({
        role: 'master',
        feature: ' Faster checkout ',
        tickets: ['WEB-1', ' ', 'WEB-2'],
        master: 'm1',
      }),
    ).toEqual({
      role: 'master',
      feature: 'Faster checkout',
      tickets: ['WEB-1', 'WEB-2'],
      master: 'm1',
    });
    expect(cleanChoice({ role: 'specialist', feature: 'x' })).toEqual({ feature: 'x' });
  });

  it('starts the orchestrator, a master over its tickets, or a child of a master', () => {
    expect(commandArgs('id1', { role: 'orchestrator', model: 'haiku' })).toEqual([
      'orchestrator',
      '--id',
      'id1',
      '--model',
      'haiku',
    ]);
    expect(
      commandArgs('id1', {
        role: 'master',
        feature: 'Faster checkout',
        tickets: ['WEB-1', 'WEB-2'],
        effort: 'low',
      }),
    ).toEqual([
      'master',
      'start',
      'Faster checkout',
      '--ticket',
      'WEB-1',
      '--ticket',
      'WEB-2',
      '--id',
      'id1',
      '--effort',
      'low',
    ]);
    expect(commandArgs('id1', { ticket: 'WEB-3', master: 'm1' })).toEqual([
      'start',
      '--id',
      'id1',
      '--ticket',
      'WEB-3',
      '--master',
      'm1',
    ]);
  });
});

describe('a support request', () => {
  const request = {
    channel: 'email',
    summary: ' Orders pending ',
    ticket: ' ',
    target: 'production',
    servers: ['app-1', ' ', 'deploy@db-1'],
    sshSide: 'wsl:Ubuntu',
  };

  it('keeps the request as texts, for the command line to check', () => {
    expect(cleanChoice({ role: 'support', support: request, model: 'opus' })).toEqual({
      role: 'support',
      model: 'opus',
      support: {
        channel: 'email',
        summary: 'Orders pending',
        target: 'production',
        servers: ['app-1', 'deploy@db-1'],
        sshSide: 'wsl:Ubuntu',
      },
    });
    expect(cleanChoice({ role: 'support', support: 'x' })).toEqual({ role: 'support' });
  });

  // Joined to their option, texts the user typed are never read as options.
  it('starts a support session with its request', () => {
    const support = cleanChoice({ role: 'support', support: { ...request, ticket: 'HD-42' } });
    expect(commandArgs('id1', { ...support, effort: 'low' })).toEqual([
      'support',
      'start',
      '--channel',
      'email',
      '--summary=Orders pending',
      '--ticket=HD-42',
      '--target=production',
      '--server=app-1',
      '--server=deploy@db-1',
      '--ssh-side',
      'wsl:Ubuntu',
      '--id',
      'id1',
      '--effort',
      'low',
    ]);
  });
});

describe('parsePreview', () => {
  it("reads what 'start --dry-run --json' prints", () => {
    const printed = JSON.stringify({
      environment: 'host',
      scope: 'review',
      projects: [
        {
          key: 'API',
          path: '/data/worktrees/API/preview',
          worktree: true,
          plan: { mode: 'detached', from: 'feat/x' },
          current: 'feat/x',
          suggestions: ['feat/x'],
        },
      ],
      leftOut: ['LIN'],
      warnings: ['w'],
      blockers: [],
    });
    expect(parsePreview(printed)).toEqual(JSON.parse(printed));
    const managed = JSON.stringify({ ...JSON.parse(printed), agent: 'project-manager' });
    expect(parsePreview(managed)?.agent).toBe('project-manager');
    expect(parsePreview(JSON.stringify({ ...JSON.parse(printed), agent: 3 }))).toBeUndefined();
  });

  it('refuses anything else', () => {
    expect(parsePreview('Instance abc starting')).toBeUndefined();
    expect(parsePreview('{"projects":[{"plan":{"mode":"jump"}}]}')).toBeUndefined();
  });
});

describe('templateArgs', () => {
  it('sets the support template through the command line, which checks it', () => {
    expect(
      templateArgs({
        path: '/home/user/support-kb',
        side: 'wsl:Ubuntu',
        prepare: ' ./prepare.sh ',
      }),
    ).toEqual([
      'config',
      'support-template',
      '/home/user/support-kb',
      '--environment',
      'wsl:Ubuntu',
      '--prepare=./prepare.sh',
    ]);
    expect(templateArgs({ path: 'C:\\kb', side: 'host', prepare: '' })).toEqual([
      'config',
      'support-template',
      'C:\\kb',
      '--environment',
      'host',
    ]);
    expect(templateArgs(undefined)).toEqual(['config', 'support-template', '--clear']);
  });

  it('refuses what is no template: an empty path, or an unknown side', () => {
    expect(templateArgs({ path: '  ', side: 'host' })).toBeUndefined();
    expect(templateArgs({ path: '/kb', side: 'mars' })).toBeUndefined();
    expect(templateArgs({ path: '-x', side: 'host' })).toBeUndefined();
    expect(templateArgs('nope')).toBeUndefined();
  });
});
