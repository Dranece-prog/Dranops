import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AgentsView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { AgentForm, AgentsDialog, draftOf, withAgentsView } from './agents.js';

const en = translator('en');

const VIEW: AgentsView = {
  places: [
    {
      label: 'user',
      agents: [
        {
          name: 'tester',
          description: 'Runs the tests.',
          prompt: 'Run them.',
          model: 'haiku',
          file: '/home/user/.claude/agents/tester.md',
        },
      ],
      skipped: [{ file: '/home/user/.claude/agents/old.md', reason: 'no name' }],
    },
    { label: 'API', project: 'API', agents: [], skipped: [] },
    { label: 'DOC', project: 'DOC', unreadable: 'Ubuntu is stopped.', agents: [], skipped: [] },
  ],
  proposals: [
    {
      project: 'API',
      reason: 'project',
      name: 'api-developer',
      description: 'Develops in the project api.',
      prompt: 'You develop.',
    },
  ],
};

const noop = () => undefined;

describe('AgentsDialog', () => {
  it('lists each place with its agents, the files the agent CLI skips, and the proposals', () => {
    const markup = renderToStaticMarkup(
      <AgentsDialog view={VIEW} projects={['API', 'DOC']} t={en} onSave={noop} onClose={noop} />,
    );
    expect(markup).toContain('Your agents');
    expect(markup).toContain('tester');
    expect(markup).toContain('Runs the tests.');
    expect(markup).toContain('haiku');
    expect(markup).toContain('/home/user/.claude/agents/old.md');
    expect(markup).toContain('skipped by the agent CLI: no name');
    expect(markup).toContain('No agent yet.');
    expect(markup).toContain('Ubuntu is stopped.');
    expect(markup).toContain('Proposed');
    expect(markup).toContain('api-developer');
    expect(markup).toContain('>Review and create</button>');
  });

  it('says when it is still reading', () => {
    const markup = renderToStaticMarkup(
      <AgentsDialog view={undefined} projects={[]} t={en} onSave={noop} onClose={noop} />,
    );
    expect(markup).toContain('Reading the agent definitions…');
  });
});

describe('AgentForm', () => {
  it('opens filled with a proposal, to be created where it was proposed', () => {
    const proposal = VIEW.proposals[0];
    if (proposal === undefined) throw new Error('no proposal');
    const draft = draftOf(proposal);
    expect(draft).toEqual({
      name: 'api-developer',
      project: 'API',
      description: 'Develops in the project api.',
      prompt: 'You develop.',
    });
    const markup = renderToStaticMarkup(
      <AgentForm
        initial={draft}
        mode="create"
        projects={['API', 'DOC']}
        t={en}
        onSave={noop}
        onCancel={noop}
      />,
    );
    expect(markup).toContain('value="api-developer"');
    expect(markup).toMatch(/<option value="API"[^>]*selected=""[^>]*>API<\/option>/);
    expect(markup).toContain('You develop.</textarea>');
    expect(markup).toContain('>Create</button>');
  });

  it('fixes the name and the place of an agent being changed', () => {
    const markup = renderToStaticMarkup(
      <AgentForm
        initial={{ name: 'tester', description: 'Runs.', prompt: 'Run.', tools: ['Read', 'Bash'] }}
        mode="edit"
        projects={[]}
        t={en}
        onSave={noop}
        onCancel={noop}
      />,
    );
    expect(markup).toMatch(/value="tester"[^>]*disabled=""|disabled=""[^>]*value="tester"/);
    expect(markup).toContain('value="Read, Bash"');
    expect(markup).toContain('>Save</button>');
  });
});

describe('withAgentsView', () => {
  it('fills an open window with what was read, and never reopens a closed one', () => {
    const opening = { mode: 'create' as const, draft: { name: 'x' } };
    expect(withAgentsView({ opening }, VIEW)).toEqual({ opening, view: VIEW });
    expect(withAgentsView(undefined, VIEW)).toBeUndefined();
  });
});
