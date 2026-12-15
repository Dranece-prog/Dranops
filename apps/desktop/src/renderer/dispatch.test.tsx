import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { StartPreviewView, TicketView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import {
  describePlan,
  DispatchCard,
  otherProjects,
  PreviewPanel,
  toggleProject,
} from './dispatch.js';

const en = translator('en');

const ticket = (id: string, projectKeys: string[]): TicketView => ({
  id,
  title: id,
  state: 'open',
  projectKeys,
  source: 'local',
  labels: [],
  assignees: [],
});
const TICKETS = [ticket('API-1', ['API', 'DOC', 'LIN'])];

describe('the projects of a choice', () => {
  it("lists the ticket's other projects, those left out unchecked, then the added ones", () => {
    expect(
      otherProjects({ ticket: 'API-1', withoutProjects: ['DOC'], addProjects: ['WEB'] }, TICKETS),
    ).toEqual([
      { key: 'DOC', fromTicket: true, chosen: false },
      { key: 'LIN', fromTicket: true, chosen: true },
      { key: 'WEB', fromTicket: false, chosen: true },
    ]);
  });

  it("leaves out a ticket's project, or adds another, and back", () => {
    const left = toggleProject({ ticket: 'API-1' }, TICKETS, 'DOC', false);
    expect(left).toEqual({ ticket: 'API-1', withoutProjects: ['DOC'] });
    expect(toggleProject(left, TICKETS, 'DOC', true)).toEqual({ ticket: 'API-1' });
    const added = toggleProject({ ticket: 'API-1' }, TICKETS, 'WEB', true);
    expect(added).toEqual({ ticket: 'API-1', addProjects: ['WEB'] });
    expect(toggleProject(added, TICKETS, 'WEB', false)).toEqual({ ticket: 'API-1' });
  });
});

describe('describePlan', () => {
  const project = (plan: StartPreviewView['projects'][number]['plan'], worktree = false) => ({
    key: 'API',
    path: '/work/api',
    worktree,
    plan,
    current: 'main',
  });

  it('says where the work goes and on which branch, for each preflight case', () => {
    expect(describePlan(project({ mode: 'create', name: 'feat/x', from: 'main' }), en)).toBe(
      'in /work/api, on a new branch feat/x from main',
    );
    expect(describePlan(project({ mode: 'join', name: 'feat/x', remoteOnly: true }), en)).toBe(
      'in /work/api, on branch feat/x, from origin',
    );
    expect(describePlan(project({ mode: 'detached', from: 'feat/x' }, true), en)).toBe(
      'in a new worktree in /work/api, on no branch, at feat/x',
    );
    expect(describePlan(project({ mode: 'stay' }), en)).toBe(
      'in /work/api, on branch main, as it is',
    );
  });
});

describe('PreviewPanel', () => {
  const preview: StartPreviewView = {
    environment: 'host',
    scope: 'full',
    leftOut: [],
    warnings: [],
    blockers: [],
    projects: [
      {
        key: 'API',
        path: '/work/api',
        worktree: false,
        plan: { mode: 'stay' },
        suggestions: [],
      },
      {
        key: 'DOC',
        path: '/work/doc',
        worktree: false,
        plan: { mode: 'stay' },
        suggestions: [],
      },
    ],
  };
  const panel = (fetching?: Parameters<typeof PreviewPanel>[0]['fetching']) =>
    renderToStaticMarkup(
      <PreviewPanel
        result={{ ok: true, preview }}
        t={en}
        onAnother={() => undefined}
        onFetch={() => undefined}
        fetching={fetching}
      />,
    );

  it('offers to fetch origin for each repository of the start', () => {
    const markup = panel();
    expect(markup).toContain('>Fetch origin for API</button>');
    expect(markup).toContain('>Fetch origin for DOC</button>');
  });

  it('says a fetch is running, done, or why it failed', () => {
    expect(panel({ project: 'API', state: 'busy' })).toMatch(
      /disabled=""[^>]*>Fetching…<\/button>/,
    );
    expect(panel({ project: 'API', state: 'done' })).toContain('Origin fetched for API.');
    const failed = panel({
      project: 'DOC',
      state: { key: 'error.command', params: { reason: 'no route to host' } },
    });
    expect(failed).toContain('The fetch failed:');
    expect(failed).toContain('no route to host');
  });
});

describe('DispatchCard', () => {
  it('opens with every field of the choice it is given, and checks the repositories', () => {
    const markup = renderToStaticMarkup(
      <DispatchCard
        projects={[
          { id: 'a', key: 'API', name: 'api', environment: 'host', path: '/work/api' },
          { id: 'w', key: 'WEB', name: 'web', environment: 'host', path: '/work/web' },
        ]}
        tickets={TICKETS}
        efforts={['low', 'high']}
        initial={{
          project: 'API',
          ticket: 'API-1',
          scope: 'review',
          effort: 'high',
          model: 'opus',
          branch: 'feat/API-1_x',
          prompt: 'Mind the cache.',
        }}
        t={en}
        preview={() => new Promise(() => undefined)}
        onStart={() => undefined}
        onCancel={() => undefined}
        onAnother={() => undefined}
        onFetch={() => Promise.resolve({ ok: true })}
      />,
    );
    expect(markup).toContain('<option value="review" selected="">Review only</option>');
    expect(markup).toMatch(/<option value="high"[^>]*selected=""[^>]*>high<\/option>/);
    expect(markup).toContain('value="opus"');
    expect(markup).toContain('value="feat/API-1_x"');
    expect(markup).toContain('Mind the cache.</textarea>');
    expect(markup).toContain('Checking the repositories…');
  });

  it('says when the start is the child of a master, and of which feature', () => {
    const markup = renderToStaticMarkup(
      <DispatchCard
        projects={[]}
        tickets={TICKETS}
        efforts={[]}
        initial={{ ticket: 'API-1', master: 'm1' }}
        masterName="Faster checkout"
        t={en}
        preview={() => new Promise(() => undefined)}
        onStart={() => undefined}
        onCancel={() => undefined}
        onAnother={() => undefined}
        onFetch={() => Promise.resolve({ ok: true })}
      />,
    );
    expect(markup).toContain('Starts as a child of the master of “Faster checkout”.');
  });
});
