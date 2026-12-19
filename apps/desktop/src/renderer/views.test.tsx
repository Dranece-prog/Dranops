import { STATUS_ORDER, type SessionStatus } from '@dranops/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { InstanceView, Overview } from '../shared/contract.js';
import { translator } from '../shared/i18n.js';
import { InstanceDetail, InstanceList, Quotas } from './views.js';

const NOW = '2026-01-01T10:00:00.000Z';
const en = translator('en');

/** The text a user reads, tags removed. */
function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function view(key: string, status: SessionStatus, extra: Partial<InstanceView> = {}): InstanceView {
  return { key, sessionId: `${key}-session`, environment: 'host', status, ...extra };
}

function overview(instances: InstanceView[]): Overview {
  return {
    now: NOW,
    language: 'en',
    demo: false,
    pseudo: false,
    projects: [],
    services: [],
    tickets: [],
    ticketSyncs: [],
    ticketFilters: {},
    efforts: [],
    templates: [],
    models: [],
    instances,
    quotas: [],
    cards: [],
    notes: [],
    written: [],
  };
}

const list = (instances: InstanceView[], t = en) =>
  text(
    renderToStaticMarkup(
      <InstanceList
        overview={overview(instances)}
        selected={undefined}
        t={t}
        onSelect={() => undefined}
      />,
    ),
  );

describe('instance list', () => {
  it('folds the ended sessions started outside Dranops into one line', () => {
    const shown = list([
      view('d1', 'working', { instanceId: 'd1', ticketId: 'WEB-1' }),
      view('x1', 'ended', { title: 'Old idea' }),
      view('x2', 'ended', { title: 'Older idea' }),
      view('x3', 'idle', { title: 'Still open' }),
      view('d2', 'ended', { instanceId: 'd2', ticketId: 'WEB-2' }),
    ]);
    expect(shown).toContain('2 ended sessions started outside Dranops');
    // A running one and the instances stay in their groups, before the folded line.
    expect(shown.indexOf('Still open')).toBeLessThan(shown.indexOf('2 ended sessions'));
    expect(shown.indexOf('WEB-2')).toBeLessThan(shown.indexOf('2 ended sessions'));
    // Its rows are still there, under the line, to be opened.
    expect(shown.indexOf('Old idea')).toBeGreaterThan(shown.indexOf('2 ended sessions'));
    const fr = translator('fr');
    expect(list([view('x1', 'ended')], fr)).toContain('1 session terminée lancée hors de Dranops');
  });

  it('shows support sessions in a track of their own, named by their request', () => {
    const shown = list([
      view('d1', 'working', { instanceId: 'd1', ticketId: 'WEB-1' }),
      view('s1', 'idle', {
        instanceId: 's1',
        role: 'support',
        support: {
          channel: 'email',
          summary: 'Orders stay pending',
          ticket: 'HD-42',
          target: 'production',
          servers: ['app-1'],
          sshSide: 'host',
        },
      }),
    ]);
    const track = shown.indexOf('Support (1)');
    expect(shown.indexOf('WEB-1')).toBeLessThan(track);
    expect(shown.indexOf('HD-42 · Orders stay pending')).toBeGreaterThan(track);
    // Not counted with the development sessions.
    expect(shown).not.toContain('Needs you (1)');
    expect(shown).not.toContain('Quiet (1)');
  });

  it("says on a master's row which of its children need the user", () => {
    const master = (status: 'needs-you' | 'working') =>
      view('m1', 'idle', {
        instanceId: 'm1',
        role: 'master',
        title: 'Faster checkout',
        feature: {
          name: 'Faster checkout',
          tickets: ['WEB-1', 'WEB-2', 'WEB-3'],
          status,
          children: [
            { key: 'c1', ticketId: 'WEB-1', standing: 'working' },
            ...(status === 'needs-you'
              ? [
                  {
                    key: 'c2',
                    ticketId: 'WEB-2',
                    standing: 'needs-you',
                    why: 'gate',
                    step: 'plan',
                  },
                  { key: 'c3c3c3c3-0000', standing: 'needs-you', why: 'question' },
                ]
              : []),
          ],
        },
      });
    expect(list([master('needs-you')])).toContain('master needs you: WEB-2, c3c3c3c3');
    expect(list([master('needs-you')], translator('fr'))).toContain(
      'vous attend : WEB-2, c3c3c3c3',
    );
    expect(list([master('working')])).not.toContain('needs you');
  });

  it("marks a free session: one of Dranops' instances with no project", () => {
    const free = view('i-free', 'idle', { instanceId: 'i-free', title: 'Sketch a plan' });
    const outside = view('s-out', 'idle', { title: 'Started elsewhere' });
    const tied = view('i-web', 'idle', { instanceId: 'i-web', projectKey: 'WEB', title: 'Fix' });
    expect(list([free])).toContain('free');
    expect(list([outside])).not.toContain('free');
    expect(list([tied])).not.toContain('free');
  });

  it.each([
    ['needs-you:permission', 'p permission'],
    ['needs-you:question', '? question'],
    ['needs-you:interrupted', '! interrupted'],
    ['blocked', 'x blocked'],
    ['unread', '* unread'],
    ['working', '> working'],
    ['idle', '- idle'],
    ['sleeping', 'z sleeping'],
    ['ended', '. ended'],
    ['archived', '# archived'],
  ] as const)('shows %s with its glyph and its word', (status, shown) => {
    expect(list([view('a', status, { ticketId: 'WEB-1' })])).toContain(`${shown} WEB-1`);
  });

  it('covers every status the core knows', () => {
    expect(STATUS_ORDER.length).toBe(10);
  });

  it('groups by state, needs you first, keeping the order it was given', () => {
    const shown = list([
      view('q', 'needs-you:question', { ticketId: 'API-1', since: '2026-01-01T09:00:00.000Z' }),
      view('u', 'unread', { ticketId: 'WEB-2', since: '2026-01-01T09:50:00.000Z' }),
      view('w', 'working', { ticketId: 'WEB-1', since: '2026-01-01T09:58:00.000Z' }),
      view('s', 'sleeping', { ticketId: 'DOC-1' }),
    ]);
    expect(shown).toBe(
      'Needs you (2) ? question API-1 1h * unread WEB-2 10m Working (1) > working WEB-1 2m Put aside or ended (1) z sleeping DOC-1',
    );
  });

  it('shows the notes written on the instance, and no heading without one', () => {
    const idle = view('i1', 'idle');
    const none = text(
      renderToStaticMarkup(
        <InstanceDetail instance={idle} now={NOW} t={en} onOpenTerminal={() => undefined} />,
      ),
    );
    expect(none).not.toContain('Notes');
    const shown = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={idle}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
          notes={[
            {
              id: 'n1',
              at: NOW,
              author: 'agent',
              text: 'Done: see the report.',
              instanceKey: 'i1',
            },
          ]}
        />,
      ),
    );
    expect(shown).toContain('Notes');
    expect(shown).toContain('Agent: Done: see the report.');
  });

  it('says which step of a workflow waits for the user', () => {
    const gate = view('g', 'needs-you:question', {
      ticketId: 'API-1',
      workflow: {
        stage: 'review',
        next: 'wait',
        steps: [
          {
            id: 'review',
            kind: 'review',
            mode: 'human',
            state: 'waiting',
            modeBy: 'template',
            runs: 1,
          },
        ],
      },
    });
    const html = renderToStaticMarkup(
      <InstanceDetail instance={gate} now={NOW} t={en} onOpenTerminal={() => undefined} />,
    );
    expect(html).toContain('step review waits for your decision');
  });

  it('offers to adopt a session started outside Dranops, and to bring its window to front', () => {
    const outside = view('x1', 'idle', { projectKey: 'WEB', focusable: true });
    const html = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={outside}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
          tickets={[
            {
              id: 'WEB-1',
              title: 'Fix the layout',
              state: 'open',
              projectKeys: ['WEB'],
              source: 'local',
              labels: [],
              assignees: [],
            },
            {
              id: 'API-1',
              title: 'Other project',
              state: 'open',
              projectKeys: ['API'],
              source: 'local',
              labels: [],
              assignees: [],
            },
            {
              id: 'WEB-2',
              title: 'Closed one',
              state: 'closed',
              projectKeys: ['WEB'],
              source: 'local',
              labels: [],
              assignees: [],
            },
          ]}
          onAdopt={() => undefined}
          onFocus={() => undefined}
        />,
      ),
    );
    expect(html).toContain('Started outside Dranops');
    expect(html).toContain('Adopt');
    expect(html).toContain('WEB-1 Fix the layout');
    expect(html).not.toContain('API-1');
    expect(html).not.toContain('WEB-2');
    expect(html).toContain('Bring its window to the front');
    // Not offered where the window cannot be found.
    const hidden = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={view('x1', 'idle')}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
          onAdopt={() => undefined}
          onFocus={() => undefined}
        />,
      ),
    );
    expect(hidden).not.toContain('Bring its window to the front');
    // Nor once the session runs in the app's own terminal: its window is this one.
    const inApp = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={view('i1', 'idle', { instanceId: 'i1', adopted: true, focusable: true })}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
          onFocus={() => undefined}
          sessionInApp
        />,
      ),
    );
    expect(inApp).not.toContain('Bring its window to the front');
  });

  it('says an instance was adopted', () => {
    const html = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={view('i1', 'idle', { instanceId: 'i1', adopted: true })}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
        />,
      ),
    );
    expect(html).toContain('Adopted: started outside Dranops');
    expect(html).not.toContain('Adopt ');
  });

  it('lists what needs the user by the oldest wait first, whatever the reason', () => {
    const shown = list([
      view('p', 'needs-you:permission', { ticketId: 'WEB-3', since: '2026-01-01T09:59:00.000Z' }),
      view('n', 'needs-you:permission', { ticketId: 'WEB-4' }),
      view('q', 'needs-you:question', { ticketId: 'API-1', since: '2026-01-01T09:00:00.000Z' }),
      view('u', 'unread', { ticketId: 'WEB-2', since: '2026-01-01T09:30:00.000Z' }),
    ]);
    expect(shown).toBe(
      'Needs you (4) ? question API-1 1h * unread WEB-2 30m p permission WEB-3 1m p permission WEB-4',
    );
  });

  it('says when there is nothing, in the chosen language', () => {
    expect(list([])).toBe('No agent sessions.');
    expect(list([], translator('fr'))).toBe('Aucune session d’agent.');
  });
});

describe('instance detail', () => {
  it('shows the status, the reason, since when, and the last answer', () => {
    const shown = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={view('i1', 'needs-you:permission', {
            instanceId: 'i1',
            ticketId: 'WEB-1',
            title: 'Fix the layout',
            detail: 'Bash',
            since: '2026-01-01T09:59:30.000Z',
            costUsd: 0.004,
            contextPercent: 31.4,
            lastAnswer: 'I need to run the tests.',
          })}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
        />,
      ),
    );
    expect(shown).toContain('Status p permission');
    expect(shown).toContain('Reason asks permission to use Bash');
    expect(shown).toContain('Since 30s ago');
    expect(shown).toContain('Cost <$0.01');
    expect(shown).toContain('Context 31%');
    expect(shown).toContain('Last answer I need to run the tests.');
    expect(shown).toContain('Open in terminal');
  });

  it('shows the ports its background tasks serve', () => {
    const shown = text(
      renderToStaticMarkup(
        <InstanceDetail
          instance={view('i1', 'idle', { detail: '1 background task', ports: [5173, 8080] })}
          now={NOW}
          t={en}
          onOpenTerminal={() => undefined}
        />,
      ),
    );
    expect(shown).toContain('Serves ports 5173, 8080');
  });

  it('asks to choose an instance when none is selected', () => {
    expect(
      text(
        renderToStaticMarkup(
          <InstanceDetail instance={undefined} now={NOW} t={en} onOpenTerminal={() => undefined} />,
        ),
      ),
    ).toBe('Select an instance to see its detail.');
  });
});

describe('quotas', () => {
  it('shows each window with its reset, or says it reset since the reading', () => {
    const shown = text(
      renderToStaticMarkup(
        <Quotas
          overview={{
            ...overview([]),
            quotas: [
              {
                window: 'five-hour',
                used: 42.4,
                resetsAt: '2026-01-01T12:20:00.000Z',
                expired: false,
                at: '2026-01-01T09:59:00.000Z',
              },
              { window: 'seven-day', expired: true, at: '2026-01-01T09:00:00.000Z' },
            ],
          }}
          t={en}
        />,
      ),
    );
    expect(shown).toBe(
      '5-hour window 42% used, resets in 2h 20m (read 1m ago) 7-day window reset since the last reading: usage not known (read 1h ago)',
    );
  });

  it('offers to read the quotas now, one short run of the agent, and says while it runs', () => {
    const idle = renderToStaticMarkup(
      <Quotas overview={overview([])} t={en} probing={false} onProbe={() => undefined} />,
    );
    expect(text(idle)).toContain('Read the quotas now');
    expect(idle).toContain('title="One short run of the agent CLI, on the cheapest model"');
    const busy = renderToStaticMarkup(
      <Quotas overview={overview([])} t={en} probing onProbe={() => undefined} />,
    );
    expect(text(busy)).toContain('Reading the quotas…');
    expect(busy).toMatch(/<button[^>]*disabled/);
  });

  it('adds the cost of today, yesterday and the last seven days, with or without quotas', () => {
    const costs = { today: 0.75, yesterday: 2, week: 2.75 };
    const line = 'Cost at API prices: today $0.75, yesterday $2.00, last 7 days $2.75';
    const without = text(
      renderToStaticMarkup(<Quotas overview={{ ...overview([]), costs }} t={en} />),
    );
    expect(without).toBe(
      `No usage figures yet. They come from sessions started with Dranops. ${line}`,
    );
    const withQuota = text(
      renderToStaticMarkup(
        <Quotas
          overview={{
            ...overview([]),
            costs,
            quotas: [{ window: 'seven-day', expired: true, at: '2026-01-01T09:00:00.000Z' }],
          }}
          t={en}
        />,
      ),
    );
    expect(withQuota).toContain(`(read 1h ago) ${line}`);
  });
});
