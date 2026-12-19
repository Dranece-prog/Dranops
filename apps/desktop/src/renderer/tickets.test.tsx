import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Overview, TicketView } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { TicketDetailView, TicketPanel, visibleTickets } from './tickets.js';

const NOW = '2026-01-02T12:00:00.000Z';
const en = translator('en');

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const ticket = (id: string, extra: Partial<TicketView> = {}): TicketView => ({
  id,
  title: `Title ${id}`,
  state: 'open',
  projectKeys: ['WEB'],
  source: 'github',
  labels: [],
  assignees: [],
  ...extra,
});

const TICKETS = [
  ticket('GH-1', { labels: ['bug'], assignees: ['user-a'] }),
  ticket('GH-2', { labels: ['bug', 'wontfix'] }),
  ticket('GH-3', { state: 'closed' }),
  ticket('API-1', { projectKeys: ['API'], source: 'local' }),
];

function overview(extra: Partial<Overview> = {}): Overview {
  return {
    now: NOW,
    language: 'en',
    demo: false,
    pseudo: false,
    projects: [],
    services: [],
    cards: [],
    tickets: TICKETS,
    ticketSyncs: [{ projectKey: 'WEB', repo: 'example-owner/web', login: 'user-a' }],
    ticketFilters: {},
    efforts: [],
    templates: [],
    models: [],
    instances: [],
    quotas: [],
    notes: [],
    written: [],
    ...extra,
  };
}

const panel = (o: Overview, project?: string) =>
  text(
    renderToStaticMarkup(
      <TicketPanel
        overview={o}
        project={project}
        selected={undefined}
        t={en}
        onSelect={() => undefined}
        onStart={() => undefined}
        onFilter={() => undefined}
        onSync={() => Promise.resolve()}
      />,
    ),
  );

describe('visibleTickets', () => {
  it('filters with the core rules and counts what it hides', () => {
    const result = visibleTickets(TICKETS, 'label:bug -label:wontfix');
    expect(result.shown.map((t) => t.id)).toEqual(['GH-1']);
    expect(result.hidden).toBe(3);
    expect(visibleTickets(TICKETS, 'assignee:@me', { login: 'user-a' }).shown).toHaveLength(1);
    expect(visibleTickets(TICKETS, 'label:bug', { all: true }).shown).toHaveLength(4);
  });

  it('shows everything with the reason when the filter cannot be read', () => {
    const result = visibleTickets(TICKETS, 'owner:me');
    expect(result.shown).toHaveLength(4);
    expect(result.error).toContain('Unknown filter');
  });
});

describe('TicketPanel', () => {
  it('shows the open tickets of the list, how many are hidden, and the age of the list', () => {
    const shown = panel(
      overview({
        ticketSyncs: [
          { projectKey: 'WEB', repo: 'example-owner/web', syncedAt: '2026-01-01T09:00:00.000Z' },
        ],
      }),
      'WEB',
    );
    expect(shown).toContain('GH-1 Title GH-1 bug');
    expect(shown).not.toContain('GH-3');
    expect(shown).not.toContain('API-1');
    expect(shown).toContain('1 hidden show all');
    expect(shown).toContain('WEB ( example-owner/web ) synced 1d ago');
  });

  it("shows a ticket's stage", () => {
    const shown = panel(overview({ tickets: [ticket('GH-1', { stage: 'review' })] }), 'WEB');
    expect(shown).toContain('GH-1 Title GH-1 Review');
  });

  it('shows what a ticket cost so far', () => {
    const shown = panel(overview({ tickets: [ticket('GH-1', { costUsd: 2.5 })] }), 'WEB');
    expect(shown).toContain('GH-1 Title GH-1 $2.50');
  });

  it('marks a list older than a day, or never synced, and says why the last sync failed', () => {
    const stale = renderToStaticMarkup(
      <TicketPanel
        overview={overview({
          ticketSyncs: [
            {
              projectKey: 'WEB',
              repo: 'example-owner/web',
              syncedAt: '2026-01-01T09:00:00.000Z',
              failure: { at: '2026-01-02T11:00:00.000Z', reason: 'HTTP 401' },
            },
          ],
        })}
        project="WEB"
        selected={undefined}
        t={en}
        onSelect={() => undefined}
        onStart={() => undefined}
        onFilter={() => undefined}
        onSync={() => Promise.resolve()}
      />,
    );
    expect(stale).toContain('class="sync stale"');
    expect(text(stale)).toContain('The last sync failed 1h ago: HTTP 401');
    expect(panel(overview(), 'WEB')).toContain('never synced');
  });

  it("uses the list's remembered filter", () => {
    const shown = panel(overview({ ticketFilters: { '*': 'state:all' } }));
    expect(shown).toContain('GH-3');
    expect(shown).not.toContain('hidden');
  });

  it('has no sync button for a list without a linked project', () => {
    expect(panel(overview(), 'API')).not.toMatch(/\bSync\b/);
    expect(panel(overview(), 'WEB')).toMatch(/\bSync\b/);
  });
});

describe('detached tickets', () => {
  it('marks them in the list, counts the open ones, and says so in the detail', () => {
    const left = ticket('ENG-4', { source: 'linear', detached: true });
    const shown = panel(overview({ tickets: [...TICKETS, left] }));
    expect(shown).toContain('ENG-4 Title ENG-4 detached');
    expect(shown).toContain(
      '1 open ticket comes from a source no project reads any more: close it with dranops ticket close ENG-4.',
    );
    const detail = text(
      renderToStaticMarkup(
        <TicketDetailView
          ticket={left}
          detail={undefined}
          error={undefined}
          t={en}
          canStart
          onStart={() => undefined}
          onSelectInstance={() => undefined}
        />,
      ),
    );
    expect(detail).toContain('Linear issue (no longer read: no project links it)');
  });
});

describe('TicketDetailView', () => {
  it('shows the notes written on the ticket, with who wrote each', () => {
    const shown = text(
      renderToStaticMarkup(
        <TicketDetailView
          ticket={ticket('WEB-1', { source: 'local' })}
          detail={undefined}
          error={undefined}
          t={en}
          canStart={false}
          onStart={() => undefined}
          onSelectInstance={() => undefined}
          notes={[
            {
              id: 'n1',
              at: NOW,
              author: 'agent',
              text: 'The cache key lacks the locale.',
              ticketId: 'WEB-1',
            },
            { id: 'n2', at: NOW, author: 'user', text: 'Ask the team first.', ticketId: 'WEB-1' },
          ]}
        />,
      ),
    );
    expect(shown).toContain('Notes');
    expect(shown).toContain('Agent: The cache key lacks the locale.');
    expect(shown).toContain('You: Ask the team first.');
  });

  it('shows branches, local or on origin only, and pull requests with their state', () => {
    const shown = text(
      renderToStaticMarkup(
        <TicketDetailView
          ticket={TICKETS[0] ?? ticket('x')}
          detail={{
            id: 'GH-1',
            branches: [
              { project: 'WEB', name: 'feat/GH-1_x', local: true, remote: true },
              { project: 'WEB', name: 'fix/GH-1-y', local: false, remote: true },
            ],
            pullRequests: [
              {
                project: 'WEB',
                number: 7,
                title: 'GH-1: x',
                state: 'closed',
                draft: false,
                branch: 'patch-1',
                branchKnown: false,
                url: 'u',
              },
            ],
            instances: [],
            unreadable: [],
            stopped: [{ project: 'DOCS', distro: 'Ubuntu' }],
          }}
          error={undefined}
          t={en}
          canStart
          onStart={() => undefined}
          onSelectInstance={() => undefined}
        />,
      ),
    );
    expect(shown).toContain('WEB feat/GH-1_x (local and on origin)');
    expect(shown).toContain('WEB fix/GH-1-y (on origin only)');
    expect(shown).toContain('#7 GH-1: x (closed unmerged, its branch is not here)');
    expect(shown).toContain('Ubuntu is stopped');
    expect(shown).toContain('Labels bug');
    expect(shown).toContain('Assigned to user-a');
  });
});

describe('Linear and Asana in the ticket list', () => {
  it('shows how the Linear team or the Asana project was last read', () => {
    const shown = panel(
      overview({
        ticketSyncs: [
          {
            projectKey: 'WEB',
            repo: 'SHOP',
            source: 'linear',
            syncedAt: '2026-01-01T09:00:00.000Z',
          },
          { projectKey: 'WEB', repo: 'Web shop', source: 'asana' },
        ],
      }),
      'WEB',
    );
    expect(shown).toContain('WEB (Linear team SHOP) synced 1d ago');
    expect(shown).toContain('WEB (Asana project &quot;Web shop&quot;) never synced');
  });

  it('names the source of a Linear issue and of an Asana task', () => {
    const detail = (source: TicketView['source']) =>
      text(
        renderToStaticMarkup(
          <TicketDetailView
            ticket={ticket('SHOP-1', { source, url: 'https://tracker.example.com/1' })}
            detail={undefined}
            error={undefined}
            t={en}
            canStart
            onStart={() => undefined}
            onSelectInstance={() => undefined}
          />,
        ),
      );
    expect(detail('linear')).toContain('Source Linear issue');
    expect(detail('asana')).toContain('Source Asana task');
  });
});
