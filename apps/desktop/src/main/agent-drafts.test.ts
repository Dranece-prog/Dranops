import { describe, expect, it } from 'vitest';

import { cleanDraft, createArgs, editArgs, parseAgents } from './agent-drafts.js';

describe('cleanDraft', () => {
  it('keeps what the window may send, trimmed, and drops the rest', () => {
    expect(
      cleanDraft({
        name: ' api-developer ',
        project: 'API',
        folder: ' ',
        description: 'Develops the API.',
        prompt: '  You develop the API.\n',
        tools: ['Read', ' ', 4, 'Bash'],
        model: '',
        proposed: 'yes',
        extra: 1,
      }),
    ).toEqual({
      name: 'api-developer',
      project: 'API',
      description: 'Develops the API.',
      prompt: 'You develop the API.',
      tools: ['Read', 'Bash'],
    });
    expect(cleanDraft({ name: 'x', proposed: true })).toEqual({ name: 'x', proposed: true });
    expect(cleanDraft(null)).toBeUndefined();
    expect(cleanDraft({ description: 'no name' })).toBeUndefined();
  });
});

describe('the command lines of a draft', () => {
  it('creates with every field, free texts attached to their option', () => {
    expect(
      createArgs({
        name: 'db',
        project: 'API',
        folder: 'src/db',
        description: '-starts with a dash',
        prompt: 'Mind the migrations.',
        tools: ['Read', 'Edit'],
        model: 'sonnet',
      }),
    ).toEqual([
      'agent',
      'create',
      'db',
      '--project',
      'API',
      '--folder',
      'src/db',
      '--description=-starts with a dash',
      '--prompt=Mind the migrations.',
      '--tools',
      'Read,Edit',
      '--model',
      'sonnet',
    ]);
    expect(createArgs({ name: 'tester', proposed: true })).toEqual([
      'agent',
      'create',
      'tester',
      '--proposed',
    ]);
  });

  it('edits only what is given', () => {
    expect(editArgs({ name: 'tester', model: 'opus' })).toEqual([
      'agent',
      'edit',
      'tester',
      '--model',
      'opus',
    ]);
  });
});

describe('parseAgents', () => {
  it('reads the lists of the command line, and refuses anything else', () => {
    const list = JSON.stringify({
      places: [
        {
          label: 'user',
          agents: [
            {
              name: 'tester',
              description: 'Runs the tests.',
              prompt: 'Run.',
              file: '/h/tester.md',
            },
          ],
          skipped: [],
        },
        { label: 'DOC', project: 'DOC', unreadable: 'Ubuntu is stopped.', agents: [], skipped: [] },
      ],
    });
    const proposals = JSON.stringify([
      { project: 'API', reason: 'project', name: 'api-developer', description: 'd', prompt: 'p' },
    ]);
    expect(parseAgents(list, proposals)).toEqual({
      places: [
        {
          label: 'user',
          agents: [
            {
              name: 'tester',
              description: 'Runs the tests.',
              prompt: 'Run.',
              file: '/h/tester.md',
            },
          ],
          skipped: [],
        },
        { label: 'DOC', project: 'DOC', unreadable: 'Ubuntu is stopped.', agents: [], skipped: [] },
      ],
      proposals: [
        { project: 'API', reason: 'project', name: 'api-developer', description: 'd', prompt: 'p' },
      ],
    });
    expect(parseAgents('{"places": 3}', '[]')).toBeUndefined();
    expect(parseAgents(list, 'not json')).toBeUndefined();
  });

  it('reads the proposal of a role, and refuses a reason it does not know', () => {
    const list = JSON.stringify({ places: [] });
    const role = { reason: 'role', name: 'master', description: 'd', prompt: 'p', model: 'sonnet' };
    expect(parseAgents(list, JSON.stringify([role]))?.proposals).toEqual([role]);
    expect(parseAgents(list, JSON.stringify([{ ...role, reason: 'boss' }]))).toBeUndefined();
  });
});
