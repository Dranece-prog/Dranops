import { describe, expect, it } from 'vitest';

import { cleanChoice, parsePreview, startArgs } from './launch-choice.js';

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
    expect(startArgs({ scope: 'test', noBranch: true })).toEqual([
      '--no-branch',
      '--scope',
      'test',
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
  });

  it('refuses anything else', () => {
    expect(parsePreview('Instance abc starting')).toBeUndefined();
    expect(parsePreview('{"projects":[{"plan":{"mode":"jump"}}]}')).toBeUndefined();
  });
});
